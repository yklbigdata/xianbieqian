/**
 * 100% local client-side privacy shield (Mainland China + Hong Kong / GBA).
 * Masks IDs, phones (+86 / +852 / spaced), emails, bank accounts, permit numbers,
 * party names, and unit addresses before any network call or localStorage write.
 */
export function maskSensitiveText(input: string): { masked: string; count: number } {
  let count = 0;
  let text = input;

  const replaceCount = (regex: RegExp, replacer: string | ((m: string, ...args: string[]) => string)) => {
    text = text.replace(regex, (...args) => {
      count += 1;
      if (typeof replacer === "function") return replacer(args[0], ...args.slice(1));
      return replacer;
    });
  };

  // Mainland 18-digit ID
  replaceCount(/(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g, "[已脱敏身份证]");
  // HKID e.g. A123456(7) or AB123456(A)
  replaceCount(/(?<![A-Za-z0-9])[A-Z]{1,2}\d{6}\([0-9A]\)/g, "[已脱敏香港身份证]");
  // HK/Macau travel permit & passport numbers
  replaceCount(/(?<![A-Za-z0-9])[HMCEG]\d{8,10}(?!\d)/g, "[已脱敏证件号]");
  // Mainland mobile (with optional spaces or hyphens)
  replaceCount(/(?<!\d)(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g, "[已脱敏手机号]");
  // Hong Kong +852 or 8-digit mobile (5/6/8/9 prefixed with label or +852)
  replaceCount(/\+?852[\s-]?\d{4}[\s-]?\d{4}/g, "[已脱敏香港电话]");
  replaceCount(/((?:电话|手机|联系|WhatsApp|Tel)[：:\s]*)([5689]\d{3}[\s-]?\d{4})(?!\d)/gi, (_m, p1) => `${p1}[已脱敏香港电话]`);
  // Email addresses
  replaceCount(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[已脱敏邮箱]");
  // Bank cards (15-19 digits, optionally grouped by spaces)
  replaceCount(/(?<!\d)(?:\d{4}[\s-]){3,4}\d{3,4}(?!\d)/g, "[已脱敏银行卡号]");
  replaceCount(/(?<!\d)\d{15,19}(?!\d)/g, "[已脱敏账号]");
  // Party / salutation personal names (skip already masked tokens)
  replaceCount(/(尊敬的\s*)([\u4e00-\u9fa5]{2,4})(\s*(?:同学|先生|女士))/g, (_m, p1, _n, p3) => `${p1}[已脱敏]${p3}`);
  replaceCount(
    /((?:甲方|乙方|出租方|承租方|委托方|购房方|购车方|联系人|签字人)(?:（[^）]{1,6}）)?[：:]\s*)([\u4e00-\u9fa5]{2,4})(?=\s|[，,。；;\n]|$)/g,
    (_m, p1) => `${p1}[已脱敏]`
  );
  // Detailed apartment/unit numbers like 3栋2单元1502室 or Room 1204
  replaceCount(/(\d{1,3}[栋座幢号楼]\s*\d{0,2}(?:单元)?\s*\d{2,5}[室房号])/g, "[已脱敏房号]");

  return { masked: text, count };
}

export function countSensitiveItems(input: string): number {
  if (!input || input.trim().length < 6) return 0;
  return maskSensitiveText(input).count;
}
