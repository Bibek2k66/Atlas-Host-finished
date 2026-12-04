import React from 'react';
import { Clock, Infinity as InfinityIcon } from 'lucide-react';
import {
  TIME_LIMIT_OPTIONS,
  getTimeLimitLabel,
  type TimeLimitPreset,
} from '../../shared/types.ts';

interface TimeLimitSelectorProps {
  value: TimeLimitPreset;
  onChange: (preset: TimeLimitPreset) => void;
  title?: string;
}

export function TimeLimitSelector({
  value,
  onChange,
  title = 'Select Server Time Limit',
}: TimeLimitSelectorProps) {
  return (
    <div className="space-y-2 pt-1">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-amber-500" />
          <span>{title}</span>
        </label>
        <span className="font-mono text-xs text-amber-500 font-semibold flex items-center gap-1">
          {value === 'permanent' && <InfinityIcon className="w-3.5 h-3.5" />}
          <span>{getTimeLimitLabel(value)}</span>
        </span>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
        {TIME_LIMIT_OPTIONS.map((opt) => {
          const active = value === opt.id;
          const isPermanent = opt.id === 'permanent';
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange(opt.id)}
              className={`py-2.5 px-2 rounded-lg border text-center transition-all ${
                active
                  ? isPermanent
                    ? 'bg-emerald-600/20 border-emerald-500 text-zinc-900 dark:text-white shadow-sm shadow-emerald-500/20'
                    : 'bg-amber-600/20 border-amber-500 text-zinc-900 dark:text-white shadow-sm shadow-amber-500/20'
                  : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <div className="font-mono text-xs font-bold truncate">{opt.label}</div>
              <div className="font-mono text-[10px] text-zinc-500">{opt.shortTag}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
