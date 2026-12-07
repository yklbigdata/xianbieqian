import type { AuditScene, MissingClauseItem, NegotiabilityLevel, RiskSeverity } from "./types.js";

export interface RawFindingDraft {
  severity: RiskSeverity;
  category: string;
  title: string;
  quote: string;
  whyRisky: string;
  revisedClause: string;
  lossEstimate?: string;
  negotiability: NegotiabilityLevel;
  ifRefusedSteps: string[];
  zhihuQuery: string;
  lawQuery: string;
  softScript: string;
  firmScript: string;
}

export interface RuleAnalysisOutput {
  docTitle: string;
  scene: Exclude<AuditScene, "auto">;
  jurisdictionNote?: string;
  fairnessScore?: number;
  fairHighlights: string[];
  findings: RawFindingDraft[];
  missingClauses: MissingClauseItem[];
}

export function detectCrossBorder(text: string): boolean {
  return /香港|港硕|港漂|港前三|港五|死约|生约|厘印|印花税|IANG|大湾区|粤港澳|跨境|海外|雇佣条例|港币|港元|418|468/i.test(
    text
  );
}

export function detectScene(text: string, hint?: AuditScene): Exclude<AuditScene, "auto"> {
  if (hint && hint !== "auto") return hint;
  if (/留学|保录|港硕|文书|网申|院校|IANG|雅思|中介服务/i.test(text)) return "study";
  if (/租期|押金|押二付一|退租|水电|房东|承租方|死约|生约|厘印|物业|托管/.test(text)) return "rent";
  if (/录用通知书|试用期|年终奖|竞业限制|劳动合同|税前|绩效工资|加班费|调岗|入职|社保/.test(text)) return "offer";
  if (/购车|定金|提车|全险|金融服务费|按揭|分期|上牌|装修|报价单|增项/.test(text)) return "consume";
  if (detectCrossBorder(text)) return "crossborder";
  return "offer";
}

export function inferDocTitle(text: string, scene: Exclude<AuditScene, "auto">): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length >= 4 && l.length <= 42);
  if (firstLine && /^【.+】$/.test(firstLine)) {
    return firstLine.replace(/^【|】$/g, "").trim();
  }
  const map: Record<Exclude<AuditScene, "auto">, string> = {
    offer: "职场 Offer / 劳动条款审阅",
    rent: "房屋租赁合同条款审阅",
    study: "留学中介服务协议审阅",
    consume: "购车 / 消费协议条款审阅",
    crossborder: "深港 / 跨境协议条款审阅",
  };
  return map[scene];
}

/**
 * Locates an LLM or rule-extracted quote inside rawText reliably,
 * handling minor punctuation/whitespace variations.
 */
export function locateQuoteOffset(
  rawText: string,
  quote: string
): { start: number; end: number; matchedText: string } {
  const cleanQuote = (quote || "").trim().replace(/^[「“"']|[」”"']$/g, "");
  if (!cleanQuote) return { start: -1, end: -1, matchedText: "" };

  const exactIdx = rawText.indexOf(cleanQuote);
  if (exactIdx >= 0) {
    return {
      start: exactIdx,
      end: exactIdx + cleanQuote.length,
      matchedText: rawText.slice(exactIdx, exactIdx + cleanQuote.length),
    };
  }

  const normChars: string[] = [];
  const origIndices: number[] = [];
  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i];
    if (!/[\s，,。；;：:、""''「」【】（）()\-—]/.test(ch)) {
      normChars.push(ch.toLowerCase());
      origIndices.push(i);
    }
  }
  const normRaw = normChars.join("");
  const normQuote = cleanQuote.replace(/[\s，,。；;：:、""''「」【】（）()\-—]/g, "").toLowerCase();

  if (normQuote.length >= 6) {
    const idx = normRaw.indexOf(normQuote);
    if (idx >= 0) {
      const start = origIndices[idx];
      const end = origIndices[Math.min(idx + normQuote.length - 1, origIndices.length - 1)] + 1;
      return { start, end, matchedText: rawText.slice(start, end) };
    }
    if (normQuote.length >= 16) {
      const head = normQuote.slice(0, 14);
      const headIdx = normRaw.indexOf(head);
      if (headIdx >= 0) {
        const start = origIndices[headIdx];
        const tailLen = Math.min(normQuote.length, normRaw.length - headIdx);
        const end = origIndices[Math.min(headIdx + tailLen - 1, origIndices.length - 1)] + 1;
        return { start, end, matchedText: rawText.slice(start, end) };
      }
    }
  }

  return { start: -1, end: -1, matchedText: cleanQuote };
}

function extractSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？\n])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

interface PatternRule {
  scenes: Array<Exclude<AuditScene, "auto">>;
  regex: RegExp;
  /** Skip rule if the matched sentence contains a clear protective / negation phrase */
  negationGuard?: RegExp;
  severity: RiskSeverity;
  category: string;
  title: string;
  whyRisky: string;
  revisedClause: string;
  lossEstimate?: string;
  negotiability: NegotiabilityLevel;
  ifRefusedSteps: string[];
  zhihuQuery: string;
  lawQuery: string;
  softScript: string;
  firmScript: string;
}

const PATTERN_RULES: PatternRule[] = [
  // ---- Offer / Employment ----
  {
    scenes: ["offer", "crossborder"],
    regex: /竞业限制|不得入职同行业|竞业协议/,
    negationGuard: /不要求|无需签署|免除竞业|不签竞业|无竞业限制/,
    severity: "high",
    category: "竞业限制",
    title: "宽口径长期竞业且违约金过高",
    whyRisky:
      "普通岗位签长期宽口径竞业，离职时公司掌握单方启动权，违约金却按数倍年薪算；2025年新规明确未接触核心商密签竞业不生效。",
    revisedClause:
      "仅限实际接触核心商业秘密的岗位适用，竞业期限不超过 6 个月、列明具体核心竞品清单，月补偿不低于离职前 12 月均薪的 50%，违约金不超过补偿总额的 3 倍。",
    lossEstimate: "若触发高倍违约金，潜在赔偿可达数倍年薪且限制 1–2 年择业",
    negotiability: "hard_evidence",
    ifRefusedSteps: [
      "邮件问清本岗位是否属于核心涉密岗及实际启动比例，保留 HR 回复截图。",
      "若被迫签字，保存日常工作仅涉通用技术、未接触商密的证据（依 2025 法释二第 13 条可主张不生效）。",
    ],
    zhihuQuery: "大厂 全员竞业限制 应届生 踩坑 违约金",
    lawQuery: "劳动争议司法解释二 第十三条 竞业限制 人社部 违约金 5倍",
    softScript: "HR 你好，看到协议里提到竞业限制，想先确认下咱们这类基础研发岗位实际离职时一般会启动竞业吗？补偿比例大概是多少？",
    firmScript:
      "依据 2025 年最高法司法解释二第 13 条和人社部指引，竞业限于涉密人员且违约金不宜超补偿总额 5 倍，能否免签或限定核心竞品名单并写清月补偿不低于 50%？",
  },
  {
    scenes: ["offer", "crossborder"],
    regex: /不缴社保|放弃社保|自愿不交社保|社保折现|无需缴纳社会保险/,
    severity: "high",
    category: "社保违规",
    title: "约定放弃或不缴社保（法定无效）",
    whyRisky:
      "2025年9月起施行的最高法司法解释二第19条明确约定不缴社保全部无效，既损失医保/养老/工伤保障，也常预示公司合规极差。",
    revisedClause: "自入职当月起，公司依法按劳动者实际月薪足额缴纳五险一金，不得以现金补贴替代社保。",
    lossEstimate: "缺少工伤、医疗与公积金兜底，年隐性福利损失通常超 2–5 万元",
    negotiability: "easy",
    ifRefusedSteps: [
      "这类红线违法条款极高概率伴随欠薪风险，若对方拒改建议慎重考虑是否入职。",
      "若已入职，保留工资流水与约定证据，可向社保稽核投诉并依第 19 条主张解除经济补偿。",
    ],
    zhihuQuery: "自愿放弃社保 协议无效 2025 司法解释二 经济补偿",
    lawQuery: "最高法 劳动争议司法解释二 第十九条 不缴社保 无效",
    softScript: "HR 你好，看到合同里写社保折现发放，因为我落户/看病需要连续参保，咱们还是按法定正常缴纳五险一金对吧？",
    firmScript: "按 2025 年最新司法解释约定不缴社保无效，请确认入职当月按实际薪资基数正常参保缴纳五险一金。",
  },
  {
    scenes: ["offer", "crossborder"],
    regex: /试用期.{0,28}(80%|八折|8折|主观|综合评估)/,
    negationGuard: /100%|不打折|全额发放|书面量化/,
    severity: "medium",
    category: "试用期风险",
    title: "试用期薪资打折且转正标准模糊",
    whyRisky:
      "试用期写满 6 个月且打折，配合「主观综合评估」无量化标准，裁员时极易被借口「不符合录用条件」零赔偿劝退。",
    revisedClause: "试用期工资不低于转正薪资的 80%（建议全额），入职首周提供书面、可量化的试用期考核指标作为唯一转正依据。",
    lossEstimate: "6 个月试用期打 8 折，期间直接少拿约 1.2 个月薪资",
    negotiability: "addendum",
    ifRefusedSteps: [
      "入职第一周主动发邮件请直属主管书面确认试用期 3 项核心产出目标。",
      "每月定期把产出周报和主管正向反馈邮件备份至个人邮箱，防范临转正被主观卡掉。",
    ],
    zhihuQuery: "试用期六个月 工资80% 主观评估 不给转正 踩坑",
    lawQuery: "劳动合同法 第十九条 第二十条 试用期 录用条件 举证",
    softScript: "HR 你好，想提前了解一下咱们岗位试用期的具体考核指标有哪些？入职后主管会给一份书面的转正目标清单吗？",
    firmScript: "建议把试用期考核标准改为书面可量化指标，删除「主观综合评估」表述，并确认试用期薪资基数是否包含固定绩效。",
  },
  {
    scenes: ["offer", "crossborder"],
    regex: /年终奖.{0,45}(离职|不予发放|单方激励|视公司)/,
    negationGuard: /按在职比例|折算发放|固定发放/,
    severity: "high",
    category: "薪酬与年终奖",
    title: "年终奖写死「发放前离职一分不发」",
    whyRisky:
      "把高比例年终奖写成单方激励且规定发放前离职清零，遇到延迟发奖或年底裁员时，干满整年也可能颗粒无收。",
    revisedClause:
      "年终奖于次年明确月份发放；因非员工过错（如裁员、组织调整）或已干满考核年度离职的，按实际在职月数折算发放。",
    lossEstimate: "一旦被年底裁员或延迟发奖逼走，可能损失 2–4 个月总包收入",
    negotiability: "hard_evidence",
    ifRefusedSteps: [
      "邮件问清往年年终奖实际发放月份、近两年实际达成比例，按保守 50% 折算进真实年薪比价。",
      "离职前尽量把当年度绩效评级截图与考勤记录留底，若遭恶意裁员可仲裁主张按比例折算。",
    ],
    zhihuQuery: "年终奖 发放前离职 不发 劳动仲裁 知乎 踩坑",
    lawQuery: "年终奖 发放前离职 最高法 指导案例 按比例发放",
    softScript: "HR 你好，看到 Offer 里写了目标年终奖，想确认下咱们往年一般几月份发放？正常绩效下大概能拿到几个月的比例？",
    firmScript: "若年终奖占总包比重较高，建议明确发放时间，并补充「非因员工过错离职的，按该年度实际在职月数折算发放」。",
  },
  {
    scenes: ["offer", "crossborder"],
    regex: /基本工资.{0,18}绩效工资/,
    negationGuard: /基本工资占.{0,4}(80|85|90)%|全额计入/,
    severity: "high",
    category: "薪资结构拆解",
    title: "基本工资与浮动绩效拆低法定基数",
    whyRisky:
      "把月薪大比例拆成浮动绩效，不仅给了公司随时扣薪的空间，还会直接拉低加班费、病假工资与裁员赔偿基数。",
    revisedClause: "明确月薪中固定基本工资占比不低于 80%，五险一金、加班基数与经济补偿均按完整月薪总额核算。",
    lossEstimate: "若绩效被扣或按低底薪算加班/N+1，实际权益可缩水 30%–50%",
    negotiability: "addendum",
    ifRefusedSteps: [
      "入职前邮件向 HR 确认该绩效部分在团队内是否属于「常规全额发放」以及历史打折频率。",
      "核对五险一金缴纳基数是否按月薪总额（而非仅按基本工资）申报。",
    ],
    zhihuQuery: "基本工资 绩效工资 对半拆 裁员赔偿 踩坑",
    lawQuery: "劳动合同法 工资拆分 绩效工资 经济补偿基数 加班费基数",
    softScript: "HR 你好，看到月薪拆成了基本工资和绩效工资，想了解下咱们团队绩效平时是按 100% 稳定发放吗？社保公积金是按总额交的吧？",
    firmScript: "请书面明确绩效考核发放细则，并确认五险一金及法定补偿基数按合同约定完整月薪计算，不接受单方无依据扣减。",
  },
  {
    scenes: ["offer", "crossborder"],
    regex: /全国任意分支|单方调整.{0,12}地点|无条件服从/,
    negationGuard: /书面协商一致|经员工同意/,
    severity: "high",
    category: "单方调岗",
    title: "可单方全国调岗且须「无条件服从」",
    whyRisky: "不锁定工作城市且写明无条件服从，不少企业裁员不想付 N+1 时就靠跨省调岗变相逼员工自己辞职。",
    revisedClause: "工作地点明确锁定为签约城市；确需变更工作城市或核心岗位的，须经双方书面协商一致。",
    lossEstimate: "若遭变相异地调岗逼退，可能直接损失数万元 N+1 离职补偿",
    negotiability: "addendum",
    ifRefusedSteps: [
      "发邮件确认「本岗位常规办公城市锁定为当前城市，是否仅为集团通用模板条款」，保存 HR 书面回复。",
      "若日后真遇恶意异地调岗，切忌签字同意或旷工，应书面提出异议并正常原址打卡留证。",
    ],
    zhihuQuery: "劳动合同 全国任意地点 调岗 逼迫离职 踩坑",
    lawQuery: "劳动合同法 第三十五条 变更工作地点 违法解除",
    softScript: "HR 你好，看到条款里写了工作地点可调整至全国分支，想确认这只是集团通用模板吧？咱们部门常规都在当前城市办公对吗？",
    firmScript: "请将工作地点明确锁定为签约城市，删除「无条件服从」，异地调动须经双方书面协商一致。",
  },
  {
    scenes: ["offer", "crossborder"],
    regex: /自愿提升|包含在绩效薪酬内|不再另行支付加班费/,
    severity: "high",
    category: "加班费免责",
    title: "把延时加班写成「自愿」免付加班费",
    whyRisky: "用格式条款预先免除法定加班费既涉嫌规避法律，也往往暗示团队加班常态化且缺乏调休保障。",
    revisedClause: "经公司安排或审批的延时及休息日加班，依法安排同等时长调休或按法定标准支付加班费。",
    lossEstimate: "长期无偿加班折算隐性时薪贬值可达 20%–35%",
    negotiability: "hard_evidence",
    ifRefusedSteps: [
      "在知乎或脉脉提前打听目标部门真实下班时间与周末加班调休规则。",
      "入职后加班务必走正式 OA 审批或保留主管派活的聊天/邮件记录作为证据。",
    ],
    zhihuQuery: "合同写自愿加班 不付加班费 合法吗 劳动仲裁 踩坑",
    lawQuery: "劳动法 第四十四条 加班费 约定放弃无效",
    softScript: "HR 你好，看到条款里提到延时工作不另付加班费，想了解下咱们团队平时加班频率高吗？周末加班一般可以正常调休吧？",
    firmScript: "建议明确经审批的休息日与法定节假日加班依法调休或计薪，不接受预先放弃法定加班权益的格式免责表述。",
  },

  // ---- Rent (SZ & HK Cross-Border) ----
  {
    scenes: ["rent", "crossborder"],
    regex: /不办理.{0,18}(备案|印花税|厘印)|未打厘印/,
    severity: "high",
    category: "深港合规",
    title: "拒办租赁备案或香港租约不打厘印",
    whyRisky:
      "香港租约未在签立后30日内打厘印，出纠纷时法庭不予采纳作证据且逾期最高罚10倍；深圳不备案则影响居住证与租房补贴。",
    revisedClause:
      "双方须在签立后 30 日内依法办理政府租赁备案及香港印花税（打厘印）登记，厘印费用按香港市场惯例由业主与租客各承担 50%。",
    lossEstimate: "未打厘印不仅丧失法庭维权凭证，补打逾期超 2 月将被罚 10 倍税款",
    negotiability: "easy",
    ifRefusedSteps: [
      "香港租房坚决不要签拒打厘印的私约；即便房东消极，租客也可自行通过香港税务局网银在 30 天内打厘印。",
      "要求核验业主房产证/香港土地注册处查册记录，防范无权转租的假房东。",
    ],
    zhihuQuery: "香港租房 不打厘印 死约生约 踩坑 维权",
    lawQuery: "香港 印花税条例 租约 打厘印 30天 10倍 罚款",
    softScript: "房东/中介你好，后续我需要办签证/居住或税务证明，咱们这份租约可以正常去打厘印/办备案吗？费用按惯例一人一半就行。",
    firmScript: "依香港《印花税条例》租约须在签立起 30 日内打厘印否则无法呈堂；请删除免办条款并写明双方均摊厘印费用。",
  },
  {
    scenes: ["rent", "crossborder"],
    regex: /(电费.{0,12}(1\.[1-9]|2)元|水费.{0,12}[6789]元|水电.{0,16}代收)/,
    negationGuard: /按供电局|政府定价|民水民电|实报实销|不加价/,
    severity: "high",
    category: "水电加价",
    title: "高价代收水电与不明捆绑管理费",
    whyRisky:
      "深圳 2023 年条例已明令禁止房东和二房东对居民水电气加价代收，高价电费夏天开空调每月多掏数百元，且须出具写明单价用量的票据。",
    revisedClause:
      "水、电、燃气严格按政府居民定价及实际表显用量实报实销，甲方每次收费须提供载明单价与用量的正规票据，不另加收损耗及隐性管理费。",
    lossEstimate: "按月均 300 度电估算，高价电费叠加杂费一年多花约 3,000–5,000 元",
    negotiability: "easy",
    ifRefusedSteps: [
      "签约前直接核实上一任租客缴费单，把每月固定杂费折进总月租横向比价。",
      "入住后若遇违规加价或拒给单价票据，留存转账记录与电表照片，可直接向深圳所在街道办举报（法规明确个人可罚 2 千–2 万）。",
    ],
    zhihuQuery: "深圳租房 电费 1.5元 违规加价 街道办 投诉 踩坑",
    lawQuery: "深圳经济特区居民生活用水电燃气价格管理若干规定 第七条 第十二条",
    softScript: "房东你好，现在深圳居民水电规定都是按政府定价实报实销的，咱们这个水电单价和额外管理费能不能按实际账单算？",
    firmScript: "依据《深圳经济特区居民生活用水电燃气价格管理若干规定》第 7、8 条，代收水电严禁加价且须明示单价用量，请改为实报实销。",
  },
  {
    scenes: ["rent", "crossborder"],
    regex: /提前退租.{0,32}押金.{0,12}(不予退还|全扣|不退)|自行寻找.{0,12}下家/,
    negationGuard: /退还全部押金|按实际损失/,
    severity: "high",
    category: "退租与押金",
    title: "提前退租既没收双月押金又强逼找下家",
    whyRisky: "同时没收高额押金、要求自找下家再收换约费属于重复惩罚，一旦工作变动或毕业离深港损失可达上万元。",
    revisedClause:
      "若乙方提前 30 日通知并协助找到经甲方认可的转租人，退还全部押金且转租服务费不超过 500 元；未转租的违约金以 1 个月租金为上限。",
    lossEstimate: "一旦中途工作变动退租，押金加换约费可能直接损失 2.5 个月房租",
    negotiability: "easy",
    ifRefusedSteps: [
      "签约前一定在微信把「如果提前退租自己找到下家，押金怎么退」问清楚并截图留证。",
      "若为香港租房，确认死约长度（港硕 1 年读研切勿签 2 年死约，可谈 1 年死约或 10+2 弹性条款）。",
    ],
    zhihuQuery: "提前退租 押金全扣 转租 手续费 二房东 踩坑",
    lawQuery: "民法典 第五百八十五条 租赁合同 违约金 过高 调整",
    softScript: "房东你好，万一后面工作变动得提前退租，如果我自己帮你找好靠谱新租客无缝接盘，押金可以正常退还、只收一点合理更名费吧？",
    firmScript: "请改为二选一：乙方协助转租成功的退还全额押金且手续费封顶 500 元；未转租的违约金不超过 1 个月租金，不得双重扣费。",
  },
  {
    scenes: ["rent", "crossborder"],
    regex: /自然老化.{0,18}自行承担|深度清洁费|墙面翻新|30\s*至\s*45\s*个工作日/,
    severity: "medium",
    category: "维修与扣押金",
    title: "自然老化甩锅租客 + 退押金拖延 45 工作日",
    whyRisky: "电器自然损耗法定归房东维修；无上限的清洁翻新折旧费和超两月退押周期是退房克扣押金的最常见套路。",
    revisedClause:
      "依据《民法典》第 712 条，房屋结构及家电自然老化由甲方负责维修；删除无标准翻新费，退房验收无损后 7 个自然日内原路退还剩余押金。",
    lossEstimate: "退房时极易被任意扣除 1,500–4,000 元清洁翻新费或长期拖欠押金",
    negotiability: "easy",
    ifRefusedSteps: [
      "交钥匙入住当天 360 度录视频拍清所有墙面划痕、家电型号与水电表底数，发房东微信确认。",
      "退房交接当场要求房东写明验房无损确认单或微信确认，避免事后翻旧账扣押金。",
    ],
    zhihuQuery: "退房 扣押金 清洁费 墙面折旧 电器自然老化 谁修 踩坑",
    lawQuery: "民法典 第七百一十二条 出租人 维修义务 自然损耗",
    softScript: "房东你好，家电正常老化故障按常理应该房东负责维修吧？另外退房验收没问题的话，押金能不能一周内退回？",
    firmScript: "依《民法典》第 712 条，非人为损坏及自然老化由甲方维修；删除模糊翻新折旧扣费，写明验收后 7 个自然日内退还押金。",
  },

  // ---- HK Study Agency ----
  {
    scenes: ["study", "crossborder"],
    regex: /保底.{0,24}(不予退费|概不退还|圆满完成)|扣除.{0,22}(60%|70%|80%|评估费|方案费)/,
    severity: "high",
    category: "保录退费陷阱",
    title: "用冷门保底充数「保录」+ 退费倒扣高比例",
    whyRisky:
      "中介把极易录取的冷门专业塞进合同当作「保录达标」拒退全款；就算全拒也先倒扣高额名目费，明显排除消费者主要权利。",
    revisedClause:
      "在合同附件列明双方确认的目标院校及具体专业清单：仅获清单内目标专业录取视为履约；全拒或仅录非目标保底专业放弃就读的，须在 15 个工作日内退还至少 80% 服务费。",
    lossEstimate: "一旦被保底专业套牢或高额倒扣，可能直接打水漂 2 万–4 万元",
    negotiability: "addendum",
    ifRefusedSteps: [
      "签约前把你真正愿意去读的专业白纸黑字写进合同附件，拒绝签含糊的「港五/相关交叉专业」。",
      "发生退费纠纷时依据《民法典》第 496、497、933 条主张格式条款无效，要求中介举证其实际直接成本。",
    ],
    zhihuQuery: "留学中介 保录协议 保底专业 不退费 港硕 踩坑 维权",
    lawQuery: "留学服务合同 民法典 第四百九十七条 第九百三十三条 退费 裁判",
    softScript: "老师你好，咱们签约核心是冲目标院校热门专业的，能不能在附件里写清只有录到目标清单里的专业才算完成保录？",
    firmScript: "请在附件写死目标专业清单：仅录非目标保底专业而我方放弃，或全部未录的，须在 15 个工作日内退还至少 80% 费用，不得按 60% 笼统倒扣。",
  },
  {
    scenes: ["study", "crossborder"],
    regex: /不向甲方提供.{0,12}密码|统一创建与保管|最多享有\s*2\s*次/,
    severity: "high",
    category: "申请知情权",
    title: "扣留网申账号邮箱密码 + 限制文书修改",
    whyRisky: "不共享网申邮箱和密码是留学圈最大黑箱：中介漏交材料、拿模板套写甚至私自确认或隐瞒拒信，学生完全蒙在鼓里。",
    revisedClause:
      "全部网申账号与申请专用邮箱须由甲方本人创建或双方实时共享密码；每篇文书须查重确认并经甲方书面定稿，未经确认不得提交网申。",
    lossEstimate: "一旦漏递或套模板被拒，直接耽误整年入学窗口与数万元申请费",
    negotiability: "easy",
    ifRefusedSteps: [
      "「不给申请邮箱密码」属于行业公认一票否决红线，正规机构均支持共享邮箱，拒改建议直接换机构。",
      "要求先看真实同背景脱敏文书样例并约定负责文书老师资历。",
    ],
    zhihuQuery: "留学中介 不给网申账号密码 邮箱 共享 港硕 踩坑",
    lawQuery: "消费者权益保护法 第八条 知情权 留学中介 网申账号",
    softScript: "老师你好，我也想第一时间看到学校补件和面试邮件，网申账号和申请邮箱咱们可以共享密码一起看对吧？",
    firmScript: "必须写入合同：全部网申账号与申请邮箱密码须实时共享给甲方，文书及每次网申递交前须经甲方书面确认。",
  },
  {
    scenes: ["study"],
    regex: /100%.*IANG|口头承诺.{0,24}(不构成|免责)|前期微信沟通.{0,24}不构成/,
    severity: "medium",
    category: "口头画饼免责",
    title: "书面免责条款一笔勾销前期销售承诺",
    whyRisky: "顾问前期微信里把留港薪资与成功率吹上天，签合同时用一句免责全部清空，事后拿聊天记录也很难直接索赔。",
    revisedClause: "将双方微信确认的核心选校梯度、文书老师资历及递交时间节点作为合同正式附件生效。",
    lossEstimate: "前期画饼落空后往往维权无据，陷入耗时数月的扯皮",
    negotiability: "addendum",
    ifRefusedSteps: [
      "不要轻信任何「100% 拿 IANG 高薪」的营销话术，IANG 续签由香港入境处独立审批。",
      "把前期顾问在微信里给的选校方案、服务频次和承诺截图整理成一页附件随合同签字。",
    ],
    zhihuQuery: "留学中介 销售口头承诺 微信记录 合同免责 维权 踩坑",
    lawQuery: "民法典 宣传承诺 欺诈 消费者权益保护法 第五十五条",
    softScript: "老师，你之前在微信帮我确认的选校定位、文书外教润色和递交时间表，咱们挑关键几条附在合同后面大家都更踏实。",
    firmScript: "请将顾问承诺的核心交付节点、文书老师背景写入合同附件，删除单方撇清前期书面沟通承诺的免责条款。",
  },

  // ---- Car / Consumption ----
  {
    scenes: ["consume"],
    regex: /定金.{0,24}(不退不换|一律不退|不可撤销)|贷款审批是否通过/,
    negationGuard: /无息退还|全额退还|可退订金/,
    severity: "high",
    category: "定金陷阱",
    title: "写死「定金」且贷款未过也不退",
    whyRisky:
      "「定金」受《民法典》第586条定金罚则约束默认不退，哪怕不是你反悔、而是银行贷款政策收紧未过，门店也可能趁机没收定金。",
    revisedClause:
      "将款项性质改为「可退订金」；或明确约定因非买方征信过错导致银行贷款未批、或门店方案变更的，须在 5 个工作日内全额无息退还。",
    lossEstimate: "若贷款审批受阻或政策变动，可能直接被没收数千元至上万元定金",
    negotiability: "easy",
    ifRefusedSteps: [
      "刷卡前坚持让销售在订单备注栏手写「若按揭未通过或无法按约定利率放款，全额退还」并盖门店公章。",
      "核对定金金额是否超过总车价 20%（超额部分法定不产生定金罚则）。",
    ],
    zhihuQuery: "买车 定金 订金 贷款没过 不退 4S店 踩坑 维权",
    lawQuery: "民法典 第五百八十六条 定金 20% 贷款未批 退还定金",
    softScript: "销售你好，我是诚心订车的，但万一后面银行按揭审批没过或者利率变了，这笔钱能备注一下按原路退还吗？",
    firmScript: "请将「定金」改为「可退订金」，或补充书面条款：因非买方征信过错导致贷款未批或未能按约定方案提车的，5 个工作日内全额退还。",
  },
  {
    scenes: ["consume"],
    regex: /金融按揭服务费|上牌代办费|提前还款.{0,18}违约金|强制.{0,12}全险|合作保险公司/,
    severity: "high",
    category: "隐性加价与捆绑",
    title: "伪「0 息」藏高额金融费 + 强制店内全险",
    whyRisky:
      "《汽车销售管理办法》第10、14条严禁价外加价、强制买保险和强制代办上牌；服务费加贵价全险算下来常比真全款多花上万元。",
    revisedClause:
      "取消强制店内保险与不合理金融服务费，由买方自主选择保险渠道及自行上牌，合同写明全部落地明细与银行真实年化利率及提前还款无违约金。",
    lossEstimate: "金融服务费 + 上牌费 + 溢价首年全险，综合多花通常达 8,000–15,000 元",
    negotiability: "easy",
    ifRefusedSteps: [
      "要求销售把车价优惠减去所有金融费、上牌费、保险溢价和提前还款违约金，算清真实总落地价再决定。",
      "若遭遇强制捆绑搭售，保留报价单与聊天录音，可向当地商务局（12315）投诉（法规可处 3 万元以下罚款）。",
    ],
    zhihuQuery: "买车 0息分期 金融服务费 强制保险 提前还款 违约金 踩坑",
    lawQuery: "汽车销售管理办法 第十条 第十四条 第三十二条 强制保险 金融服务费",
    softScript: "销售你好，我看分期方案多了金融服务费和上牌代办费，这两项能减免吗？上牌我自己去车管所办就行，首年保险我也想对比下外面报价。",
    firmScript: "依《汽车销售管理办法》第 14 条不得强制搭售保险及代办服务，请列清真实总落地价、取消附加费并写明提前还款无违约金。",
  },
  {
    scenes: ["consume"],
    regex: /延期在\s*90\s*日以内|不构成乙方违约|折算为店内售后代金券/,
    severity: "medium",
    category: "延期免责与赠品缩水",
    title: "超长延期免责 + 赠品不写型号随意折券",
    whyRisky: "给门店留 90 天免责期等于拖近五个月都不能退单，赠品不写明品牌型号提车时极易换成廉价杂牌或限额代金券。",
    revisedClause:
      "明确最晚交车日期，逾期超过 30 日甲方有权无责解约并要求双倍返还定金或全额退款；全部赠品在附件写明具体品牌、型号与质保期，不得单方折券。",
    lossEstimate: "赠品缩水与超期锁死资金/错失补贴，隐性损失常达 3,000–8,000 元",
    negotiability: "easy",
    ifRefusedSteps: [
      "要求销售在订单补充页写死具体交车截止日，以及贴膜/充电桩的品牌型号（如龙膜/3M/原厂桩）。",
      "提车验车前勿签「已满意验收」确认单，核对铭牌生产日期防库存车。",
    ],
    zhihuQuery: "新能源 提车延期 退定金 4S店 赠品 贴膜 代金券 踩坑",
    lawQuery: "民法典 逾期交付 解除合同 汽车赠品 品牌型号",
    softScript: "销售你好，90 天免责期太长了，超过约定提车日期 30 天还没交车可以写无责退订吧？送的膜和充电桩能顺手写清具体品牌吗？",
    firmScript: "写明最晚交车日期且逾期超 30 日可无责退订，附件列明所有赠品品牌型号与质保期限，删除单方折算代金券条款。",
  },
];

function buildMissingClauses(scene: Exclude<AuditScene, "auto">, isCrossBorder: boolean): MissingClauseItem[] {
  if (scene === "offer" || scene === "crossborder") {
    return [
      {
        id: "miss-1",
        title: "未写明五险一金缴存基数与比例",
        whyImportant: "部分企业按最低基数缴纳五险一金，每月实得隐性福利可差出 1,500–3,000 元。",
        suggestedAddition: "请邮件确认：五险一金按完整月薪足额缴纳，公积金缴存比例为多少（如 12%）。",
        zhihuSearchQuery: "入职 Offer 社保公积金 最低基数 踩坑",
      },
      {
        id: "miss-2",
        title: "未写明签字费 / 补贴 / 期权归属与退还条件",
        whyImportant: "含签字费或搬迁费的 Offer 常暗含不满一年离职须全额退还税前金额条款。",
        suggestedAddition: "落笔前问清所有补贴与股票归属周期，以及试用期离职是否涉及退费。",
        zhihuSearchQuery: "大厂 签字费 离职退还 税前 踩坑",
      },
    ];
  }
  if (scene === "rent") {
    return [
      {
        id: "miss-1",
        title: isCrossBorder ? "未约定深港交房原有瑕疵与水电底数存证" : "未附交房水电表底数与原有瑕疵清单",
        whyImportant: "入住未拍墙面与家电原有划痕，退房时极易被扣数千元翻新费。",
        suggestedAddition: "交钥匙当天录像+拍水电底数和家具瑕疵，发房东微信确认留底。",
        zhihuSearchQuery: "租房 入住验收 拍照 退房扣押金 避坑",
      },
      {
        id: "miss-2",
        title: "未约定房东违约提前收房赔偿与空气检测",
        whyImportant: "合同只罚租客提前退租，却未约束房东违约卖房或串串房甲醛超标赔偿。",
        suggestedAddition: "补充：甲方提前解约须退押金并赔 1–2 个月租金；新装修房须提供合格空气检测。",
        zhihuSearchQuery: "深圳租房 串串房 甲醛 房东提前收房 赔偿",
      },
    ];
  }
  if (scene === "study") {
    return [
      {
        id: "miss-1",
        title: "未约定文书老师资历与不满意更换机制",
        whyImportant: "签约前是资深顾问聊，付费后转给流水线兼职套模板写文书是行业高发套路。",
        suggestedAddition: "补充：明确主责文书老师背景，若首稿套模板严重或沟通不畅，甲方有权无偿更换一次。",
        zhihuSearchQuery: "留学中介 换文书老师 套模板 港硕 踩坑",
      },
      {
        id: "miss-2",
        title: "未写明网申递交截止日违约责任与退款时限",
        whyImportant: "港校滚动录取错过首轮大幅拉低成功率；不写退款天数中介可无限拖延。",
        suggestedAddition: "补充：目标项目开放 15 日内递交，因乙方延误错过截止日全额退费；符合退费条件 15 工作日内到账。",
        zhihuSearchQuery: "港硕 留学中介 拖延递交 退款时限 踩坑",
      },
    ];
  }
  return [
    {
      id: "miss-1",
      title: "未写明车辆生产日期上限（防库存车 / 运损车）",
      whyImportant: "不写生产日期上限，提车时可能塞给你存放半年以上的库存车或运损修复车。",
      suggestedAddition: "补充：交付车辆须为出厂 3 个月内全新未损商品车，否则甲方有权换车或全额退订。",
      zhihuSearchQuery: "买新车 库存车 运损车 提车验车 合同 避坑",
    },
    {
      id: "miss-2",
      title: "未写明三电终身质保的全部免责限制",
      whyImportant: "新能源终身质保常隐藏首任车主、年里程上限、必须在店续保保养等免责陷阱。",
      suggestedAddition: "要求销售把三电终身质保全部触发和免责条件打印签字留存。",
      zhihuSearchQuery: "新能源 终身质保 限制条件 首任车主 踩坑",
    },
  ];
}

function detectFairHighlights(rawText: string): string[] {
  const hits: string[] = [];
  if (/按政府定价|民水民电|供电局标准|实报实销/.test(rawText)) hits.push("水电按政府定价/实报实销，无加价代收套路");
  if (/打厘印|印花税.{0,12}(平摊|各付一半)|办理.{0,8}备案/.test(rawText)) hits.push("明确依法办理租赁备案或打厘印登记");
  if (/不要求.{0,8}竞业|无需签署竞业|无竞业限制/.test(rawText)) hits.push("未附加不合理全员竞业限制义务");
  if (/全额缴纳五险一金|足额缴纳社保|100%.*试用期|试用期.{0,8}全额/.test(rawText)) hits.push("社保或试用期薪资按足额标准执行");
  if (/书面协商一致|7\s*个?(?:自然|工作)?日内退还押金|共享.{0,8}(邮箱|密码)/.test(rawText)) hits.push("关键变更、退押周期或知情权写明书面边界");
  if (/可退订金|贷款未批.{0,12}全额退还/.test(rawText)) hits.push("已明确约定非买方过错全额退款保障");
  return hits.slice(0, 3);
}

export function analyzeClausesByRule(rawText: string, sceneHint?: AuditScene): RuleAnalysisOutput {
  const scene = detectScene(rawText, sceneHint);
  const isCrossBorder = detectCrossBorder(rawText);
  const sentences = extractSentences(rawText);
  const findings: RawFindingDraft[] = [];

  for (const rule of PATTERN_RULES) {
    if (!rule.scenes.includes(scene) && !(isCrossBorder && rule.scenes.includes("crossborder"))) {
      continue;
    }
    const matchedSentence = sentences.find((s) => rule.regex.test(s) && (!rule.negationGuard || !rule.negationGuard.test(s)));
    if (!matchedSentence) continue;
    findings.push({
      severity: rule.severity,
      category: rule.category,
      title: rule.title,
      quote: matchedSentence.slice(0, 140),
      whyRisky: rule.whyRisky,
      revisedClause: rule.revisedClause,
      lossEstimate: rule.lossEstimate,
      negotiability: rule.negotiability,
      ifRefusedSteps: rule.ifRefusedSteps,
      zhihuQuery: rule.zhihuQuery,
      lawQuery: rule.lawQuery,
      softScript: rule.softScript,
      firmScript: rule.firmScript,
    });
  }

  return {
    docTitle: inferDocTitle(rawText, scene),
    scene,
    jurisdictionNote: isCrossBorder
      ? "检测到深港 / 跨境相关条款，已为你同步对照内地与香港两地现行制度与实务差异。"
      : undefined,
    fairHighlights: detectFairHighlights(rawText),
    findings: findings.slice(0, 6),
    missingClauses: buildMissingClauses(scene, isCrossBorder),
  };
}
