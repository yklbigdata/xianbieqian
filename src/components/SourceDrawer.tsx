import { useEffect } from "react";
import { ExternalLink, MessageCircle, ThumbsUp, X } from "lucide-react";
import type { ZhihuCaseItem } from "../types";
import { safeHref } from "../api";
import { AuthorAvatar } from "./AuthorAvatar";

interface SourceDrawerProps {
  source: ZhihuCaseItem | null;
  clauseTitle?: string;
  onClose: () => void;
}

export function SourceDrawer({ source, clauseTitle, onClose }: SourceDrawerProps) {
  useEffect(() => {
    if (!source) return;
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
  }, [source, onClose]);

  if (!source) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="知乎原答核验"
    >
      <div
        className="flex h-full w-full max-w-[460px] flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#EBEBEB] px-5 py-3.5">
          <div className="min-w-0">
            <span className="text-[15px] font-bold text-[#191B1F]">知乎过来人原答核验</span>
            {clauseTitle && <p className="truncate text-[12px] text-[#767E8C]">关联条款：{clauseTitle}</p>}
          </div>
          <button
            type="button"
            aria-label="关闭原答抽屉"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#646A73] hover:bg-[#F6F6F6] hover:text-[#191B1F]"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="flex items-center gap-2.5">
            <AuthorAvatar name={source.authorName} src={source.authorAvatar} sizeClass="size-9" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[14.5px] font-semibold text-[#191B1F]">{source.authorName}</span>
                {source.editYear && (
                  <span className="rounded bg-[#F6F6F6] px-1.5 py-0.5 text-[11px] text-[#767E8C]">
                    {source.editYear} 年
                  </span>
                )}
              </div>
              {source.authorBadgeText && (
                <p className="truncate text-[12px] text-[#767E8C]">{source.authorBadgeText}</p>
              )}
            </div>
          </div>

          <h3 className="mt-4 text-[16px] font-bold leading-snug text-[#191B1F]">{source.title}</h3>

          {!source.metricsUnavailable && (
            <div className="mt-2 flex items-center gap-3 text-[12.5px] text-[#767E8C]">
              <span className="inline-flex items-center gap-1">
                <ThumbsUp className="size-3.5" />
                {source.voteUpCount.toLocaleString("zh-CN")} 人赞同
              </span>
              {source.commentCount > 0 && (
                <span className="inline-flex items-center gap-1">
                  <MessageCircle className="size-3.5" />
                  {source.commentCount} 条评论
                </span>
              )}
            </div>
          )}

          <div className="mt-4 rounded-lg border-l-[3px] border-[#1772F6] bg-[#F7FAFF] px-3.5 py-3 text-[14px] leading-relaxed text-[#191B1F]">
            {source.excerpt}
          </div>

          {source.topComment && (
            <div className="mt-4 rounded-lg bg-[#F6F6F6] px-3.5 py-2.5">
              <p className="text-[12px] font-medium text-[#767E8C]">评论区补充提醒</p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-[#191B1F]">{source.topComment}</p>
            </div>
          )}
        </div>

        <div className="border-t border-[#EBEBEB] px-5 py-3.5">
          <a
            href={safeHref(source.url)}
            target="_blank"
            rel="noreferrer"
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1772F6] px-4 py-2 text-[14px] font-medium text-white transition hover:bg-[#0E5FD8]"
          >
            <span>去知乎读完原答</span>
            <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
