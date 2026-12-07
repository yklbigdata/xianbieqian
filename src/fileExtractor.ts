/**
 * Zero-dependency browser file extractor for real contracts:
 * - `.docx`: parses ZIP End-of-Central-Directory + decompresses `word/document.xml`
 *   via native `DecompressionStream("deflate-raw")` and extracts paragraphs cleanly.
 * - `.txt` / `.md`: decodes UTF-8 and auto-falls back to GB18030 if Windows GBK mojibake is detected.
 */

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前浏览器暂不支持内置 DOCX 解压，请复制合同文字直接粘贴。");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function extractDocxXml(buf: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  const decoder = new TextDecoder("utf-8");

  // Locate ZIP End of Central Directory signature (0x06054b50)
  let eocd = -1;
  const minPos = Math.max(0, bytes.length - 65558);
  for (let i = bytes.length - 22; i >= minPos; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("DOCX 文件格式异常，请确认未加密或改用复制粘贴。");

  const cdEntries = view.getUint16(eocd + 10, true);
  let cdOffset = view.getUint32(eocd + 16, true);

  for (let i = 0; i < cdEntries; i += 1) {
    if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));

    if (name === "word/document.xml") {
      const lNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);
      const rawXmlBytes = method === 0 ? slice : method === 8 ? await inflateRaw(slice) : null;
      if (!rawXmlBytes) throw new Error("暂不支持该压缩方式的 DOCX，请直接复制正文粘贴。");
      return decoder.decode(rawXmlBytes);
    }
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }

  throw new Error("未在 DOCX 中找到正文内容（word/document.xml），请确认文件未损坏。");
}

function xmlToPlainParagraphs(xml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, "application/xml");
  const paragraphs = Array.from(doc.getElementsByTagName("w:p"));
  const lines: string[] = [];
  for (const p of paragraphs) {
    const texts = Array.from(p.getElementsByTagName("w:t")).map((t) => t.textContent || "");
    const line = texts.join("").trim();
    if (line) lines.push(line);
  }
  return lines.join("\n");
}

export async function extractTextFromFile(file: File): Promise<{ text: string; truncated: boolean }> {
  const MAX_LEN = 8000;
  const lower = file.name.toLowerCase();
  const buf = await file.arrayBuffer();

  let raw = "";
  if (lower.endsWith(".docx")) {
    const xml = await extractDocxXml(buf);
    raw = xmlToPlainParagraphs(xml);
  } else if (lower.endsWith(".txt") || lower.endsWith(".md") || file.type.startsWith("text/")) {
    raw = new TextDecoder("utf-8").decode(buf);
    // Auto-detect GBK / GB18030 Chinese text files exported from Windows Word/Notepad
    if (raw.includes("\uFFFD")) {
      try {
        raw = new TextDecoder("gb18030").decode(buf);
      } catch {
        // keep UTF-8 result
      }
    }
  } else {
    throw new Error("目前支持导入 .docx、.txt 或 .md 文件；PDF 合同请直接复制文字粘贴。");
  }

  const clean = raw.replace(/\r\n/g, "\n").trim();
  if (clean.length < 8) {
    throw new Error("文件内容过短或为空，请检查文件或直接粘贴合同正文。");
  }
  return {
    text: clean.slice(0, MAX_LEN),
    truncated: clean.length > MAX_LEN,
  };
}
