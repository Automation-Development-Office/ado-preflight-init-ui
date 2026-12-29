/**
 * Storage class typeahead — shows all discovered classes when opened.
 *
 * Native HTML datalist filters by the current input value, so a selected
 * "nfs-csi" hid every other class. This control keeps selection and search
 * separate: open → full list; typing → filter; manual entry still allowed.
 *
 * The menu is portaled and fixed-positioned so parent overflow / narrow flex
 * rows (Install AAP span-6 + Refresh) cannot clip it to a few pixels wide.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button as PfButton, TextInput } from '@patternfly/react-core';
import {
  buildStorageClassOptions,
  filterVisibleStorageClassOptions,
  labelForStorageClassOption
} from './storageClassFieldOptions.mjs';

const MENU_MIN_WIDTH_PX = 256;

export default function StorageClassSelect({
  id,
  'aria-label': ariaLabel = 'Storage class',
  value = '',
  classes = [],
  onChange,
  placeholder = 'storage-class-name',
  isDisabled = false,
  unsupported = [],
  unsupportedLabel = ''
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [menuBox, setMenuBox] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const filterRef = useRef(null);

  const current = String(value || '');

  useEffect(() => {
    if (!isOpen) setFilterText('');
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setMenuBox(null);
      return undefined;
    }
    const update = () => {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setMenuBox({
        top: rect.bottom + 4,
        left: rect.left,
        width: Math.max(rect.width, MENU_MIN_WIDTH_PX)
      });
    };
    update();
    window.addEventListener('resize', update);
    // Capture scroll from overflow ancestors (Install AAP card / form).
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onDoc = (event) => {
      const t = event.target;
      if (rootRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setIsOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [isOpen]);

  const options = useMemo(
    () => buildStorageClassOptions({ current, classes }),
    [current, classes]
  );
  const visible = useMemo(
    () => filterVisibleStorageClassOptions(options, filterText),
    [options, filterText]
  );
  const trimmedFilter = String(filterText || '').trim();
  const exactMatch = options.some(
    (item) => item.name.toLowerCase() === trimmedFilter.toLowerCase()
  );
  const showCreate = Boolean(trimmedFilter) && !exactMatch;

  const selectValue = (next) => {
    onChange?.(String(next || '').trim());
    setIsOpen(false);
    setFilterText('');
  };

  const openMenu = () => {
    if (isDisabled) return;
    setIsOpen(true);
    // Never seed the filter from the selected value — that recreated the
    // datalist bug (nfs-csi selected → only nfs-csi visible).
    setFilterText('');
    queueMicrotask(() => filterRef.current?.focus());
  };

  const menu = isOpen && menuBox
    ? createPortal(
      (
        <div
          ref={menuRef}
          id={`${id}-menu`}
          role="listbox"
          data-testid="storage-class-select-menu"
          style={{
            position: 'fixed',
            zIndex: 10000,
            top: menuBox.top,
            left: menuBox.left,
            width: menuBox.width,
            minWidth: MENU_MIN_WIDTH_PX,
            background: '#fff',
            color: '#151515',
            border: '1px solid #d2d2d2',
            borderRadius: 4,
            boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
            maxHeight: 260,
            overflow: 'auto',
            padding: 8
          }}
        >
          <TextInput
            ref={filterRef}
            id={`${id}-filter`}
            value={filterText}
            placeholder="Type to filter or enter a class name"
            aria-label={`${ariaLabel} filter`}
            data-testid="storage-class-select-filter"
            onChange={(_, next) => setFilterText(next)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                if (showCreate) selectValue(trimmedFilter);
                else if (visible.length === 1) selectValue(visible[0].name);
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setIsOpen(false);
              }
            }}
          />
          <div style={{ marginTop: 8 }}>
            {visible.map((item) => (
              <button
                key={item.name}
                type="button"
                role="option"
                aria-selected={item.name === current}
                data-testid={`storage-class-option-${item.name}`}
                onClick={() => selectValue(item.name)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  border: 'none',
                  borderRadius: 4,
                  background: item.name === current ? '#e7f1fa' : 'transparent',
                  cursor: 'pointer',
                  fontWeight: item.name === current ? 600 : 400
                }}
              >
                {labelForStorageClassOption(item)}
                {item.default ? (
                  <span style={{ marginLeft: 8, fontSize: 12, color: '#6a6e73' }}>Default</span>
                ) : null}
                {unsupported.includes(item.name) ? (
                  <span style={{ marginLeft: 8, fontSize: 12, color: '#c9190b' }}>{unsupportedLabel}</span>
                ) : null}
              </button>
            ))}
            {showCreate && (
              <button
                type="button"
                role="option"
                aria-selected={false}
                data-testid="storage-class-option-create"
                onClick={() => selectValue(trimmedFilter)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  border: 'none',
                  borderRadius: 4,
                  background: 'transparent',
                  cursor: 'pointer'
                }}
              >
                {`Use "${trimmedFilter}"`}
              </button>
            )}
            {!visible.length && !showCreate && (
              <div style={{ padding: '8px 10px', color: '#6a6e73', fontSize: 13 }}>
                No matching storage classes
              </div>
            )}
          </div>
        </div>
      ),
      document.body
    )
    : null;

  return (
    <div
      ref={rootRef}
      data-testid="storage-class-select"
      style={{ flex: '1 1 12rem', minWidth: '12rem', position: 'relative' }}
    >
      <div ref={triggerRef} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <TextInput
          id={id}
          value={current}
          isDisabled={isDisabled}
          placeholder={placeholder}
          aria-label={ariaLabel}
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={`${id}-menu`}
          onChange={(_, next) => {
            // Typing in the closed field updates the value and opens filtered search.
            onChange?.(next);
            setFilterText(next);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={openMenu}
          onClick={openMenu}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              setIsOpen(false);
              setFilterText('');
            }
            if (event.key === 'ArrowDown' && !isOpen) {
              event.preventDefault();
              openMenu();
            }
          }}
          style={{ flex: 1, minWidth: 0 }}
        />
        {current && !isDisabled ? (
          <PfButton
            variant="plain"
            aria-label="Clear storage class"
            onClick={() => selectValue('')}
          >
            ✕
          </PfButton>
        ) : null}
      </div>
      {menu}
    </div>
  );
}
