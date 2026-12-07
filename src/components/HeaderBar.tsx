import { HelpCircle, LogOut } from "lucide-react";
import type { AuthStatus } from "../types";
import { AuthorAvatar } from "./AuthorAvatar";

interface HeaderBarProps {
  auth: AuthStatus;
  onGoHome: () => void;
  onOpenRules: () => void;
  onLogout: () => void;
}

export function HeaderBar({ auth, onGoHome, onOpenRules, onLogout }: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#EBEBEB] bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-[54px] max-w-[1160px] items-center justify-between px-4">
        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-2.5 text-left transition hover:opacity-90"
        >
          <span className="inline-flex size-7 items-center justify-center rounded-[7px] bg-[#DC2626] text-[14px] font-bold text-white shadow-sm">
            审
          </span>
          <span className="text-[17px] font-bold tracking-tight text-[#191B1F]">先别签</span>
          <span className="hidden rounded bg-[#F6F6F6] px-2 py-0.5 text-[12px] text-[#767E8C] sm:inline">
            知乎踩坑红线审阅台
          </span>
        </button>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenRules}
            className="inline-flex items-center gap-1 text-[13px] text-[#646A73] transition hover:text-[#1772F6]"
          >
            <HelpCircle className="size-4" />
            <span>审阅规则</span>
          </button>

          {auth.enabled && !auth.loggedIn && (
            <a
              href="/api/auth/login"
              className="rounded-full border border-[#1772F6] px-3 py-1 text-[13px] font-medium text-[#1772F6] transition hover:bg-[#EBF5FF]"
            >
              知乎登录
            </a>
          )}

          {auth.enabled && auth.loggedIn && auth.user && (
            <div className="flex items-center gap-2">
              <AuthorAvatar name={auth.user.name} src={auth.user.avatarUrl} sizeClass="size-6" />
              <span className="hidden max-w-[96px] truncate text-[13px] text-[#191B1F] sm:inline">
                {auth.user.name}
              </span>
              <button
                type="button"
                aria-label="退出登录"
                onClick={onLogout}
                className="text-[#8590A6] hover:text-[#191B1F]"
              >
                <LogOut className="size-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
