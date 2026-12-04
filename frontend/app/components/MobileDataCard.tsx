import type { ReactNode } from "react";

type MobileDataCardProps = {
  title: ReactNode;
  badge?: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
};

export function MobileDataCard({ title, badge, subtitle, children, actions, className = "" }: MobileDataCardProps) {
  return (
    <article className={`mobile-record ${className}`}>
      <div className="record-heading">
        <div className="record-title">{title}</div>
        {badge && <div className="record-status">{badge}</div>}
      </div>
      {subtitle && <div className="record-meta">{subtitle}</div>}
      <div className="record-body">{children}</div>
      {actions && <div className="record-actions">{actions}</div>}
    </article>
  );
}

type RowProps = {
  label: ReactNode;
  value: ReactNode;
  valueClassName?: string;
  emphasis?: boolean;
  className?: string;
};

export function MobileDataCardRow({ label, value, emphasis, valueClassName = "", className = "" }: RowProps) {
  return (
    <dl className={`record-field ${className}`}>
      <dt>{label}</dt>
      <dd className={`${emphasis ? "record-amount" : ""} ${valueClassName}`}>{value}</dd>
    </dl>
  );
}

export function MobileDataCardActions({ primary, children }: { primary?: ReactNode; children?: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-1">{primary}{children}</div>;
}
