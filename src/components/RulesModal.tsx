import { useEffect } from "react";
import { ShieldCheck, X } from "lucide-react";

interface RulesModalProps {
  open: boolean;
  onClose: () => void;
}

export function RulesModal({ open, onClose }: RulesModalProps) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="先别签审阅规则"
    >
      <div
        className="max-h-[85vh] w-full max-w-[520px] overflow-y-auto rounded-xl bg-white p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#F0F1F4] pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-[#DC2626]" />
            <h2 className="text-[16px] font-bold text-[#191B1F]">「先别签」是怎么帮你排雷的？</h2>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={onClose}
            className="rounded-full p-1 text-[#646A73] hover:bg-[#F6F6F6]"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3.5 text-[13.5px] leading-relaxed text-[#444A54]">
          <div>
            <h3 className="font-semibold text-[#191B1F]">1. 本地先脱敏，合同不入库</h3>
            <p className="mt-0.5">
              点击「一键本地脱敏」会先在你浏览器里把手机号、身份证、邮箱和称呼姓名替换为 [已脱敏]；服务端不落盘、不写数据库，仅在内存短时缓存以支撑当次追问。
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-[#191B1F]">2. 为什么一定要对照知乎真实踩坑史？</h3>
            <p className="mt-0.5">
              光看法条往往看不出潜规则（比如把保底冷门专业算进「保录履约」、把年终奖写成单方激励、城中村水电加价代收）。系统为每处风险条款检索真实知乎过来人回答，重度降权留学/营销机构号，并支持点击「看原答」回站验真。
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-[#191B1F]">3. 现行法规与深港双城规则核验</h3>
            <p className="mt-0.5">
              每条风险同步调用全网实时检索核对现行法律与地方条例；涉及香港租房厘印、死约生约、IANG 签证或深港跨境雇佣时，自动标注两地规则差异。
            </p>
          </div>
          <div className="rounded-lg bg-[#FFFBEB] px-3.5 py-2.5 text-[12.5px] text-[#92400E]">
            免责提示：本工具输出基于知乎公开讨论与公开法规资料整理，用于签约前风险初筛与谈判沟通参考，不构成正式执业律师法律意见。涉及大额交易或复杂股权协议建议同步咨询专业律师。
          </div>
        </div>
      </div>
    </div>
  );
}
