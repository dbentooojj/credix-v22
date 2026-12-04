"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Banknote, X, type LucideIcon } from "lucide-react";
import { useGlobalScrollLock } from "./useGlobalScrollLock";

import styles from "./ModalBase.module.css";

export const modalInputClass = styles.control;
export const modalLabelClass = styles.label;

interface ModalBaseProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  children: ReactNode;
  footer?: ReactNode;
  size?: string;
  bodyClassName?: string;
}

export function ModalBase({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = "max-w-lg",
  icon: Icon = Banknote,
  bodyClassName = "",
}: ModalBaseProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const subtitleId = useId();
  useGlobalScrollLock(open);
  useModalFocus(open, onClose, panelRef);

  if (!open) return null;

  return (
    <div className={styles.overlay} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
        className={`${styles.dialog} ${size}`}
      >
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <span className={styles.titleIcon} aria-hidden="true"><Icon /></span>
            <div className="min-w-0">
              <h2 id={titleId}>{title}</h2>
              {subtitle && <p id={subtitleId} className={styles.subtitle}>{subtitle}</p>}
            </div>
          </div>
          <button aria-label="Fechar" className={styles.close} onClick={onClose} type="button">
            <X width={20} height={20} />
          </button>
        </div>
        <div className={`${styles.scrollBody} ${styles.content} ${bodyClassName}`}>{children}</div>
        {footer && <div className={styles.footer}>{footer}</div>}
      </div>
    </div>
  );
}

function useModalFocus(open: boolean, onClose: () => void, panelRef: { current: HTMLDivElement | null }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'))
        .filter((dialog) => dialog.getClientRects().length > 0);
      if (!dialogs.at(-1)?.contains(panelRef.current)) return;
      if (event.key === "Escape") onCloseRef.current();
      if (event.key !== "Tab") return;
      const focusable = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? []).filter((item) => item.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panelRef.current)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, [open, panelRef]);
}

export function ModalBtnGhost({
  children,
  onClick,
  disabled,
  className = "",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      className={`${styles.secondary} ${className}`}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

export function ModalBtnPrimary({
  children,
  onClick,
  disabled,
  type = "button",
  variant = "blue",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
  variant?: "blue" | "emerald" | "red";
  className?: string;
}) {
  return (
    <button
      className={`${styles.primary} ${variant === "blue" ? "" : styles[variant]} ${className}`}
      disabled={disabled}
      onClick={onClick}
      type={type}
    >
      {children}
    </button>
  );
}

export function ModalBalance({ label, value, heading }: {
  label: string;
  value: string;
  heading?: ReactNode;
}) {
  return (
    <div className={styles.balance}>
      {heading}
      <dl><dt>{label}</dt><dd>{value}</dd></dl>
    </div>
  );
}

export function ModalField({
  label,
  children,
  full,
}: {
  label: string;
  children: ReactNode;
  full?: boolean;
}) {
  return (
    <div className={full ? "col-span-full min-w-0" : "min-w-0"}>
      <label className="block">
        <span className={styles.label}>{label}</span>
        {children}
      </label>
    </div>
  );
}
