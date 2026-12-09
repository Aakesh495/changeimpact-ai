'use client';

import { useRef, type KeyboardEvent } from 'react';

export interface TabOption<T extends string> {
  id: T;
  label: string;
}

export function TabList<T extends string>({
  idPrefix,
  ariaLabel,
  tabs,
  activeTab,
  onSelectTab,
}: {
  idPrefix: string;
  ariaLabel: string;
  tabs: ReadonlyArray<TabOption<T>>;
  activeTab: T;
  onSelectTab: (tabId: T) => void;
}) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activateAt = (index: number) => {
    const target = tabs[index];
    if (!target) return;
    onSelectTab(target.id);
    buttonRefs.current[index]?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      activateAt((idx + 1) % tabs.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      activateAt((idx - 1 + tabs.length) % tabs.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      activateAt(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      activateAt(tabs.length - 1);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex flex-wrap gap-2 border-b border-slate-800 pb-3"
    >
      {tabs.map((tab, idx) => {
        const selected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            id={`${idPrefix}-tab-${tab.id}`}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelectTab(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={
              selected
                ? 'rounded-lg border border-cyan-400/50 bg-cyan-950/60 px-4 py-2 text-sm font-semibold text-cyan-200'
                : 'rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-2 text-sm font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100'
            }
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
