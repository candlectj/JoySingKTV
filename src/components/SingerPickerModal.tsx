import { useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { Singer } from "../api/types";

interface Props {
  open: boolean;
  singerName: string;
  singers: Singer[];
  onSelect: (name: string) => void;
  onClose: () => void;
}

export function SingerPickerModal({
  open,
  singerName,
  singers,
  onSelect,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [newSingerInput, setNewSingerInput] = useState("");

  if (!open) return null;

  const handleSelect = (name: string) => {
    setNewSingerInput("");
    onSelect(name);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={t("mobile.singerModalTitle")}
    >
      <div className="w-full max-w-md space-y-4 rounded-3xl border-2 border-slate-600 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-white">
            {t("mobile.singerModalTitle")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("mobile.close")}
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        <div className="flex max-h-60 flex-wrap gap-2.5 overflow-y-auto">
          <button
            type="button"
            onClick={() => handleSelect("")}
            className={`min-h-[48px] rounded-xl border-2 px-4 text-lg font-bold ${
              !singerName.trim()
                ? "border-indigo-400 bg-indigo-600 text-white"
                : "border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700"
            }`}
          >
            {t("mobile.guestSinger")}
          </button>
          {singers.map((sg) => {
            const isSelected =
              singerName.trim().toLowerCase() === sg.name.toLowerCase();
            return (
              <button
                key={sg.id}
                type="button"
                onClick={() => handleSelect(sg.name)}
                className={`min-h-[48px] rounded-xl border-2 px-4 text-lg font-bold ${
                  isSelected
                    ? "border-indigo-400 bg-indigo-600 text-white"
                    : "border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700"
                }`}
              >
                {sg.name}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newSingerInput.trim()) {
              handleSelect(newSingerInput);
            }
          }}
          className="flex gap-2 pt-2"
        >
          <input
            type="text"
            value={newSingerInput}
            onChange={(e) => setNewSingerInput(e.target.value)}
            placeholder={t("mobile.newSingerPlaceholder")}
            className="min-h-[52px] flex-1 rounded-xl border-2 border-slate-600 bg-slate-950 px-4 text-lg text-white placeholder-slate-400 focus:border-indigo-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newSingerInput.trim()}
            className="min-h-[52px] rounded-xl bg-indigo-600 px-5 text-lg font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("mobile.useName")}
          </button>
        </form>
      </div>
    </div>
  );
}
