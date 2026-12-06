import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface Props {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
  size?: "sm" | "md";
}

export function Pagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  size = "md",
}: Props) {
  const { t } = useTranslation();

  if (totalItems === 0 || totalPages <= 1) {
    return null;
  }

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);

  const btnSize =
    size === "sm"
      ? "h-8 min-w-[32px] px-2 text-xs"
      : "h-9 min-w-[36px] px-2.5 text-xs";

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
      <span className="text-xs text-slate-400">
        {t("pagination.showing", { start, end, total: totalItems })}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          aria-label={t("pagination.prev")}
          className={`inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 ${btnSize}`}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t("pagination.prev")}</span>
        </button>

        <span className="px-2 font-mono text-xs font-semibold text-slate-300">
          {t("pagination.pageOf", { page, total: totalPages })}
        </span>

        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          aria-label={t("pagination.next")}
          className={`inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 ${btnSize}`}
        >
          <span className="hidden sm:inline">{t("pagination.next")}</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
