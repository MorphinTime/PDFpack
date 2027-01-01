'use client';

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import styles from './admin.module.css';

export interface UserMenuAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
}

interface UserActionsMenuProps {
  userName: string;
  actions: UserMenuAction[];
  disabled?: boolean;
}

const MENU_WIDTH = 200;
const MENU_GAP = 6;
const VIEWPORT_PAD = 8;

export function UserActionsMenu({ userName, actions, disabled }: UserActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedHeight = menuRef.current?.offsetHeight || actions.length * 38 + 16;
    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_PAD;
    const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight + VIEWPORT_PAD;
    const top = openUp
      ? Math.max(VIEWPORT_PAD, rect.top - estimatedHeight - MENU_GAP)
      : Math.min(window.innerHeight - estimatedHeight - VIEWPORT_PAD, rect.bottom + MENU_GAP);
    const left = Math.max(
      VIEWPORT_PAD,
      Math.min(window.innerWidth - MENU_WIDTH - VIEWPORT_PAD, rect.right - MENU_WIDTH)
    );
    setPos({ top, left, openUp });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)');
    items?.[0]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const close = (restoreFocus = false) => {
      setOpen(false);
      if (restoreFocus) {
        triggerRef.current?.focus();
      }
    };

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') || []
        );
        if (items.length === 0) return;
        e.preventDefault();
        const curIdx = items.indexOf(document.activeElement as HTMLButtonElement);
        let nextIdx = 0;
        if (e.key === 'ArrowDown') nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % items.length;
        if (e.key === 'ArrowUp') nextIdx = curIdx <= 0 ? items.length - 1 : curIdx - 1;
        if (e.key === 'Home') nextIdx = 0;
        if (e.key === 'End') nextIdx = items.length - 1;
        items[nextIdx]?.focus();
      }
    };

    const onScrollOrResize = () => close(false);

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

  if (actions.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Actions for ${userName}`}
        title="More actions"
        className={`${styles.actionBtn} ${styles.menuTriggerBtn}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
      >
        <MoreHorizontal size={16} strokeWidth={1.9} aria-hidden="true" />
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={`Actions for ${userName}`}
              className={`${styles.actionMenu} ${pos.openUp ? styles.actionMenuUp : ''}`}
              style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}
              onClick={(e) => e.stopPropagation()}
            >
              {actions.map((action) => (
                <React.Fragment key={action.id}>
                  {action.dividerBefore && <div className={styles.actionMenuDivider} role="separator" />}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={action.disabled}
                    title={action.title}
                    className={`${styles.actionMenuItem} ${action.danger ? styles.actionMenuItemDanger : ''}`}
                    onClick={() => {
                      setOpen(false);
                      action.onSelect();
                    }}
                  >
                    {action.icon && <span className={styles.actionMenuIcon} aria-hidden="true">{action.icon}</span>}
                    <span>{action.label}</span>
                  </button>
                </React.Fragment>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
