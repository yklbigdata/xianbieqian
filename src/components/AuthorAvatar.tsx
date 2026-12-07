import { useEffect, useState } from "react";

interface AuthorAvatarProps {
  name: string;
  src?: string;
  sizeClass?: string;
}

const COLORS = [
  "bg-[#EBF5FF] text-[#1772F6]",
  "bg-[#FFF1F2] text-[#DC2626]",
  "bg-[#FFFBEB] text-[#D97706]",
  "bg-[#ECFDF5] text-[#059669]",
  "bg-[#F3E8FF] text-[#7C3AED]",
];

export function AuthorAvatar({ name, src, sizeClass = "size-6" }: AuthorAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initial = (name || "知").trim().slice(0, 1);
  const colorIdx = initial.charCodeAt(0) % COLORS.length;

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} shrink-0 rounded-full object-cover ring-1 ring-[#EBEBEB]`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${sizeClass} inline-flex shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${COLORS[colorIdx]}`}
    >
      {initial}
    </span>
  );
}
