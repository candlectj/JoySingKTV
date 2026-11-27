import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export const DEFAULT_LIST_BATCH_SIZE = 50;

/**
 * Slices a list into progressive batches and auto-loads more via IntersectionObserver
 * when the sentinel approaches the scroll viewport.
 */
export function useProgressiveList<T>(
  items: T[],
  resetKey: string | number,
  batchSize = DEFAULT_LIST_BATCH_SIZE
) {
  const [visibleCount, setVisibleCount] = useState(batchSize);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(batchSize);
  }, [resetKey, batchSize]);

  const visibleItems = useMemo(
    () => items.slice(0, visibleCount),
    [items, visibleCount]
  );

  const hasMore = visibleItems.length < items.length;
  const remainingCount = Math.max(0, items.length - visibleItems.length);

  const loadMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(items.length, prev + batchSize));
  }, [items.length, batchSize]);

  useEffect(() => {
    if (!hasMore) return;
    const target = sentinelRef.current;
    if (!target || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore();
        }
      },
      {
        root: scrollRootRef.current,
        rootMargin: "160px",
      }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadMore, visibleItems.length]);

  return {
    visibleItems,
    totalCount: items.length,
    hasMore,
    remainingCount,
    loadMore,
    sentinelRef,
    scrollRootRef,
  };
}

interface FooterProps {
  shownCount: number;
  totalCount: number;
  hasMore: boolean;
  remainingCount: number;
  onLoadMore: () => void;
  sentinelRef: React.RefObject<HTMLDivElement | null>;
  batchSize?: number;
  size?: "sm" | "lg";
}

export function ProgressiveListFooter({
  shownCount,
  totalCount,
  hasMore,
  remainingCount,
  onLoadMore,
  sentinelRef,
  batchSize = DEFAULT_LIST_BATCH_SIZE,
  size = "sm",
}: FooterProps) {
  const { t } = useTranslation();

  if (totalCount <= batchSize && !hasMore) {
    return null;
  }

  const isLarge = size === "lg";

  return (
    <div
      className={`flex flex-col items-center gap-2 ${
        isLarge ? "pt-3 pb-1" : "px-3 py-2.5"
      }`}
    >
      {hasMore && <div ref={sentinelRef} className="h-1 w-full" aria-hidden="true" />}
      <p className={isLarge ? "text-xs text-slate-400" : "text-[11px] text-slate-400"}>
        {t("library.showingCount", { shown: shownCount, total: totalCount })}
      </p>
      {hasMore && (
        <button
          type="button"
          onClick={onLoadMore}
          className={
            isLarge
              ? "min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 active:bg-slate-600"
              : "rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
          }
        >
          {t("library.showMore", { count: remainingCount })}
        </button>
      )}
    </div>
  );
}
