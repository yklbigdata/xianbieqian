import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

async function post(baseUrl, p, body) {
  const res = await fetch(`${baseUrl}${p}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function runTests() {
  // 1. Static Kanshan assets
  const kanshanDir = path.join(rootDir, "public", "assets", "kanshan");
  for (const gif of ["wave.gif", "laptop.gif", "sway.gif", "idle.gif", "dribble.gif"]) {
    const p = path.join(kanshanDir, gif);
    assert.ok(fs.existsSync(p) && fs.statSync(p).size > 10000, `Missing Kanshan GIF: ${gif}`);
  }
  console.log("PASS: Kanshan GIFs present.");

  // 2. Pure helpers, verified 2025-2026 legal anchors, & anti-false-positive rule guards
  const { cleanWebTitle, trimToSentence } = await import("../dist-server/zhihuClient.js");
  assert.equal(cleanWebTitle("香港身份续签到底看什么?高专优IANG全说清_材料_业务_税单"), "香港身份续签到底看什么?高专优IANG全说清");
  assert.equal(trimToSentence("第一句很完整。第二句也很完整，但是后面突然很长很长", 16), "第一句很完整。第二句也很完整。");

  const { matchStatutoryAnchor, buildCrossBorderComparison } = await import("../dist-server/legalAnchors.js");
  assert.ok(matchStatutoryAnchor("24个月竞业限制")?.statutoryRef?.includes("法释〔2025〕12号"));
  assert.ok(matchStatutoryAnchor("自愿放弃社保")?.statutoryRef?.includes("第19条"));
  assert.ok(matchStatutoryAnchor("香港租约打厘印")?.statutoryRef?.includes("Cap.117"));
  assert.ok(matchStatutoryAnchor("香港雇佣连续性合约468")?.statutoryRef?.includes("468"));
  assert.equal(buildCrossBorderComparison("rent", "香港死约")?.length, 3);

  const { analyzeClausesByRule, detectCrossBorder, locateQuoteOffset } = await import("../dist-server/ruleAnalyzer.js");
  const sampleText = "第一条：试用期为六个月，试用期薪资按80%发放。第二条：离职后24个月竞业限制。";
  const loc = locateQuoteOffset(sampleText, "试用期为六个月,试用期薪资按 80% 发放");
  assert.ok(loc.start >= 0 && loc.end > loc.start, "locateQuoteOffset must tolerate minor punctuation/space diffs");
  assert.equal(detectCrossBorder("香港租房死约一年不打厘印"), true);
  assert.equal(detectCrossBorder("深圳普通二手房交易"), false);

  const ruleOut = analyzeClausesByRule(sampleText, "offer");
  assert.ok(ruleOut.findings.length >= 2, "rule analyzer should detect probation + non-compete");
  assert.ok(ruleOut.findings.every((f) => f.revisedClause.length >= 10 && f.ifRefusedSteps.length >= 1));

  // Anti-false-positive regression: clean fair offer & clean fair lease MUST produce 0 rule findings
  const cleanOffer = analyzeClausesByRule(
    "本公司依法代收代缴个人所得税并按完整月薪足额缴纳五险一金。本公司不要求员工签署竞业限制协议。试用期薪资100%全额发放，一切工作地点变更须经双方书面协商一致。",
    "offer"
  );
  assert.equal(cleanOffer.findings.length, 0, `clean offer must trigger 0 rule findings, got: ${JSON.stringify(cleanOffer.findings.map((x) => x.title))}`);
  assert.ok(cleanOffer.fairHighlights.length >= 2, "clean offer should surface fair highlights");

  const cleanLease = analyzeClausesByRule(
    "水电费严格按政府定价民水民电实报实销，不加收额外费用。双方依法办理政府租赁备案及香港打厘印登记且费用各付一半，退房验收无损后7个自然日内退还押金。",
    "rent"
  );
  assert.equal(cleanLease.findings.length, 0, `clean lease must trigger 0 rule findings, got: ${JSON.stringify(cleanLease.findings.map((x) => x.title))}`);
  console.log("PASS: Legal anchors, anti-false-positive guards & offset locator.");

  // 3. Live Express API end-to-end
  const { startServer } = await import("../dist-server/index.js");
  const server = startServer(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.service, "xianbieqian");
    assert.equal(health.version, "2.0");

    const samples = await fetch(`${baseUrl}/api/samples`).then((r) => r.json());
    assert.equal(samples.items.length, 4);

    // Non-string & short input cleanly rejected with 400 (no crash)
    assert.equal((await post(baseUrl, "/api/audit/analyze", { text: 12345 })).status, 400);
    assert.equal((await post(baseUrl, "/api/audit/analyze", { text: "租房" })).status, 400);

    // Sample: GBA / HK cross-border rent contract
    const rentRes = await post(baseUrl, "/api/audit/analyze", { sampleId: "gba-rent" });
    assert.equal(rentRes.status, 200, JSON.stringify(rentRes.data));
    const rent = rentRes.data;
    assert.equal(rent.isCrossBorder, true);
    assert.equal(rent.crossBorderDiff?.length, 3, "GBA dual-column diff required");
    assert.ok(rent.keyDates.length >= 2, "key dates for .ics export required");
    assert.ok(rent.fairnessScore >= 8 && rent.fairnessScore <= 98);
    assert.ok(rent.findings.length >= 3);
    assert.ok(
      rent.findings.every(
        (f) =>
          f.revisedClause.length >= 10 &&
          f.ifRefusedSteps.length >= 1 &&
          ["easy", "addendum", "hard_evidence"].includes(f.negotiability)
      ),
      "v2 finding fields required on every finding"
    );

    // Stateless follow-up resilience (simulates server restart by sending unknown auditId + findingContext)
    const f0 = rent.findings[0];
    const fuRes = await post(baseUrl, "/api/audit/followup", {
      auditId: "simulated-restarted-session",
      findingId: f0.id,
      question: "房东说这是中介统一模板不能改条款怎么办？",
      findingContext: {
        docTitle: rent.docTitle,
        category: f0.category,
        title: f0.title,
        quote: f0.quote,
        lawQuery: f0.lawQuery,
        softScript: f0.softScript,
      },
    });
    assert.equal(fuRes.status, 200, JSON.stringify(fuRes.data));
    assert.ok(fuRes.data.answer.length >= 15);
    assert.ok(fuRes.data.actionTip.length >= 10);

    // Non-crossborder honest green-light test on fair contract
    const fairRes = await post(baseUrl, "/api/audit/analyze", {
      text: "录用通知书：工作地点锁定为深圳市南山区，如需变更须经双方书面协商一致。试用期三个月薪资100%全额发放，按书面量化指标考核。公司依法按完整月薪足额缴纳五险一金，且不要求员工签署竞业限制协议。",
      scene: "offer",
    });
    assert.equal(fairRes.status, 200, JSON.stringify(fairRes.data));
    assert.equal(fairRes.data.isCrossBorder, false);
    assert.equal(fairRes.data.jurisdictionNote, undefined);
    assert.equal(fairRes.data.counts.high, 0, `fair offer must have 0 high risks, got: ${JSON.stringify(fairRes.data.findings)}`);
    assert.equal(fairRes.data.verdictLevel, "fair");

    console.log("PASS: XianBieQian v2 full suite (legal anchors, anti-false-positive, GBA diff, stateless followup, fair green-light).");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
