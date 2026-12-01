import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftToLine, ArrowRightToLine, CheckCheck, CircleX, CopyPlus, Plus, Save, SquareX, X } from 'lucide-react';
import { activateTab, appStore, currentTabs, duplicateTab, moveTab, requestCloseTabs, requestNewLabel, saveTab, toast } from '../state/app';
import { tabsToClose } from '../state/tabs';
import { isMacPlatform } from '../editor/shortcuts';
import { focusFirst, Item, moveFocus } from './ElementMenu';
import { t } from '../i18n';

const MAC = isMacPlatform();

interface MenuRequest {
  key: string;
  x: number;
  y: number;
}

/**
 * The tabs of the open labels, above the canvas. Click shows a tab, the middle
 * button or × closes it, a drag changes the order, and a right-click opens
 * the tab menu. The arrow keys move between the tabs.
 */
export function TabStrip() {
  const { activeTab } = appStore.use();
  const tabs = currentTabs();
  const [menu, setMenu] = useState<MenuRequest>();
  const [drop, setDrop] = useState<{ index: number; after: boolean }>();
  const dragFrom = useRef<number | undefined>(undefined);
  const stripRef = useRef<HTMLDivElement>(null);

  // The active tab is always visible, also after Ctrl+Tab or a new tab.
  useEffect(() => {
    stripRef.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab, tabs.length]);

  const openMenu = (key: string, x: number, y: number, el: HTMLElement) => {
    // The context menu key gives no pointer position: open the menu under the tab.
    if (x === 0 && y === 0) {
      const r = el.getBoundingClientRect();
      x = r.left + 8;
      y = r.bottom;
    }
    setMenu({ key, x, y });
  };

  const onTabKey = (e: ReactKeyboardEvent<HTMLDivElement>, index: number, key: string) => {
    const focusTab = (i: number) => stripRef.current?.querySelectorAll<HTMLElement>('[role=tab]')[i]?.focus();
    if (e.key === 'ArrowRight') focusTab((index + 1) % tabs.length);
    else if (e.key === 'ArrowLeft') focusTab((index - 1 + tabs.length) % tabs.length);
    else if (e.key === 'Home') focusTab(0);
    else if (e.key === 'End') focusTab(tabs.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') activateTab(key);
    else if (e.key === 'Delete') requestCloseTabs([key]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (dragFrom.current === undefined) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const r = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    if (drop?.index !== index || drop.after !== after) setDrop({ index, after });
  };

  const onDrop = (e: DragEvent<HTMLDivElement>, index: number) => {
    const from = dragFrom.current;
    if (from === undefined) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    // The place in the list after the dragged tab was taken out.
    let to = after ? index + 1 : index;
    if (from < to) to--;
    moveTab(from, to);
    dragFrom.current = undefined;
    setDrop(undefined);
  };

  return (
    <div className="tab-bar">
      <div
        className="tab-strip"
        role="tablist"
        aria-label={t('tabs.label')}
        ref={stripRef}
        onWheel={(e) => {
          // A mouse wheel scrolls the tabs sideways.
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
        }}
        onDoubleClick={(e) => {
          // A double-click on the empty part of the strip starts a new label, as in browsers.
          if (e.target === e.currentTarget) requestNewLabel();
        }}
      >
        {tabs.map((tab, index) => {
          const active = tab.key === activeTab;
          const name = tab.template.name.trim() || t('labels.untitled');
          const size = `${tab.template.widthMm} × ${tab.template.heightMm} mm`;
          const tip = [name, size, tab.dirty ? t('app.notSaved') : ''].filter(Boolean).join('\n');
          const dropClass = drop?.index === index ? (drop.after ? ' drop-after' : ' drop-before') : '';
          return (
            <div
              key={tab.key}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              className={`tab${active ? ' active' : ''}${tab.dirty ? ' dirty' : ''}${dropClass}`}
              title={tip}
              draggable
              onClick={() => activateTab(tab.key)}
              onMouseDown={(e) => {
                // The middle button closes the tab, without the scroll mode of the browser.
                if (e.button === 1) e.preventDefault();
              }}
              onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                requestCloseTabs([tab.key]);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu(tab.key, e.clientX, e.clientY, e.currentTarget);
              }}
              onKeyDown={(e) => onTabKey(e, index, tab.key)}
              onDragStart={(e) => {
                dragFrom.current = index;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', name);
              }}
              onDragOver={(e) => onDragOver(e, index)}
              onDrop={(e) => onDrop(e, index)}
              onDragEnd={() => {
                dragFrom.current = undefined;
                setDrop(undefined);
              }}
            >
              {/* The size under the name, so that the tabs stay narrow. */}
              <span className="tab-text">
                <span className="tab-name">{name}</span>
                <span className="tab-size">{size}</span>
              </span>
              {tab.dirty && <span className="tab-dot" aria-hidden="true" />}
              {/* Every tab has its × button, also the tabs that are not active. */}
              <button
                type="button"
                className="tab-close"
                tabIndex={-1}
                aria-label={t('tabs.closeNamed', { name })}
                title={t('tabs.closeTitle')}
                onClick={(e) => {
                  e.stopPropagation();
                  requestCloseTabs([tab.key]);
                }}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" className="tab-new" title={t('app.newLabelTitle')} aria-label={t('labels.newLabel')} onClick={requestNewLabel}>
        <Plus size={16} />
      </button>
      {menu && <TabMenu request={menu} onClose={() => setMenu(undefined)} />}
    </div>
  );
}

/** The right-click menu of a tab. Nothing happens until the user chooses an item. */
function TabMenu(props: { request: MenuRequest; onClose: () => void }) {
  const { request, onClose } = props;
  appStore.use();
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>();
  const restoreFocus = useRef<Element | null>(document.activeElement);

  const close = () => {
    onClose();
    if (restoreFocus.current instanceof HTMLElement && restoreFocus.current.isConnected) restoreFocus.current.focus();
  };

  // Close on a click outside the menu, Escape, scrolling, resizing and window changes.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onClose, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onClose, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, []);

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const r = menuRef.current.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(request.x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(request.y, window.innerHeight - r.height - 8)),
    });
  }, [request]);

  // A hidden element cannot take the focus, so wait until the menu has its position.
  useEffect(() => {
    if (pos) focusFirst(menuRef.current);
  }, [pos === undefined]);

  const tabs = currentTabs();
  const order = tabs.map((tab) => tab.key);
  const index = order.indexOf(request.key);
  const tab = tabs[index];
  if (!tab) return null;
  const dirty = (key: string) => tabs.find((item) => item.key === key)?.dirty ?? false;
  const run = (fn: () => unknown) => () => {
    close();
    fn();
  };
  const closeItems = (which: 'this' | 'others' | 'left' | 'right' | 'saved' | 'all') => run(() => requestCloseTabs(tabsToClose(order, request.key, which, dirty)));

  return createPortal(
    <div
      ref={menuRef}
      className="ctx-menu"
      role="menu"
      aria-label={t('tabs.menu')}
      style={pos ? { left: pos.left, top: pos.top } : { left: request.x, top: request.y, visibility: 'hidden' }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') e.stopPropagation();
        moveFocus(e);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Item icon={CopyPlus} label={t('labels.duplicate')} onClick={run(() => void duplicateTab(request.key))} />
      <Item
        icon={Save}
        label={t('common.save')}
        disabled={!tab.dirty && Boolean(tab.template.id)}
        onClick={run(() => void saveTab(request.key).catch((err: unknown) => toast(t('tabs.saveFailed', { error: (err as Error).message }), 'error')))}
      />
      <div className="ctx-sep" />
      <Item icon={X} label={t('tabs.close')} keys={MAC ? '⌘W' : 'Ctrl+W'} onClick={closeItems('this')} />
      <Item icon={SquareX} label={t('tabs.closeOthers')} disabled={order.length < 2} onClick={closeItems('others')} />
      <Item icon={ArrowLeftToLine} label={t('tabs.closeLeft')} disabled={index === 0} onClick={closeItems('left')} />
      <Item icon={ArrowRightToLine} label={t('tabs.closeRight')} disabled={index === order.length - 1} onClick={closeItems('right')} />
      <Item icon={CheckCheck} label={t('tabs.closeSaved')} disabled={!tabs.some((item) => !item.dirty)} onClick={closeItems('saved')} />
      <Item icon={CircleX} label={t('tabs.closeAll')} onClick={closeItems('all')} />
    </div>,
    document.body,
  );
}
