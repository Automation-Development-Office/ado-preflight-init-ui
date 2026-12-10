/**
 * Storage class typeahead — shows all discovered classes when opened.
 *
 * Native HTML datalist filters by the current input value, so a selected
 * "nfs-csi" hid every other class. This control keeps selection and search
 * separate: open → full list; typing → filter; manual entry still allowed.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button as PfButton, TextInput } from '@patternfly/react-core';
import {
  buildStorageClassOptions,
  filterVisibleStorageClassOptions,
  labelForStorageClassOption
} from './storageClassFieldOptions.mjs';

export default function StorageClassSelect({
  id,
  'aria-label': ariaLabel = 'Storage class',
  value = '',
  classes = [],
  onChange,
  placeholder = 'nfs-csi',
  isDisabled = false
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const rootRef = useRef(null);
  const filterRef = useRef(null);

  const current = String(value || '');

  useEffect(() => {
    if (!isOpen) setFilterText('');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onDoc = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setIsOpen(false);
      }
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
    setFilterText('');
    queueMicrotask(() => filterRef.current?.focus());
  };

  return (
    <div
      ref={rootRef}
      data-testid="storage-class-select"
      style={{ flex: 1, minWidth: 0, position: 'relative' }}
    >
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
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
          style={{ flex: 1 }}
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

      {isOpen && (
        <div
          id={`${id}-menu`}
          role="listbox"
          data-testid="storage-class-select-menu"
          style={{
            position: 'absolute',
            zIndex: 6000,
            left: 0,
            right: 0,
            top: 'calc(100% + 4px)',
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
      )}
    </div>
  );
}
