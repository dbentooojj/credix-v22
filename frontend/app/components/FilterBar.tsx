"use client";

import { SlidersHorizontal } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

type FilterBarProps = {
  className: string;
  search: ReactNode;
  children: ReactNode;
  active: Array<string | false | null | undefined>;
  searchLast?: boolean;
};

export function FilterBar({ className, search, children, active, searchLast }: FilterBarProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const labels = active.filter(Boolean);
  const searchField = <div className="filter-search">{search}</div>;

  return (
    <div className={`filter-bar ${className}`}>
      {!searchLast && searchField}
      <button type="button" className="filter-toggle" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        <SlidersHorizontal size={16} aria-hidden="true" /> Filtros
      </button>
      <div id={id} className="filter-fields" data-open={open}>{children}</div>
      {searchLast && searchField}
      {labels.length > 0 && <p className="filter-summary" aria-label="Filtros ativos">{labels.join(" · ")}</p>}
    </div>
  );
}
