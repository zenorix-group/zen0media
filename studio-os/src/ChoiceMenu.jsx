import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export function ChoiceMenu({ label, value, options, onChange, compact = false }) {
  const id = useId();
  const entries = Object.entries(options);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(0);
  const root = useRef(null);
  const trigger = useRef(null);
  const items = useRef([]);

  useEffect(() => {
    if (!open) return;
    items.current[focused]?.focus();
  }, [open, focused]);

  useEffect(() => {
    if (!open) return;
    function outside(event) {
      if (!root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  function show(fallback = 0) {
    const selected = entries.findIndex(([key]) => key === String(value));
    setFocused(selected < 0 ? fallback : selected);
    setOpen(true);
  }

  function closeAndFocus() {
    setOpen(false);
    trigger.current?.focus();
  }

  function onListKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndFocus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setFocused(index => (index + (event.key === 'ArrowDown' ? 1 : entries.length - 1)) % entries.length);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setFocused(event.key === 'Home' ? 0 : entries.length - 1);
    }
  }

  return <div ref={root} className={'choice-field' + (compact ? ' choice-compact' : '')} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <span className="choice-label" id={id + '-label'}>{label}</span>
    <div className="choice-control">
      <button className="choice-trigger" type="button" ref={trigger} aria-labelledby={id + '-label ' + id + '-value'}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id + '-options' : undefined}
        onClick={() => { if (open) setOpen(false); else show(); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            show(event.key === 'ArrowUp' ? entries.length - 1 : 0);
          }
        }}>
        <span id={id + '-value'}>{options[value] ?? 'Choose an option'}</span><ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && <div className="choice-options" id={id + '-options'} role="listbox" aria-labelledby={id + '-label'} onKeyDown={onListKeyDown}>
        {entries.map(([key, title], index) => <button key={key} type="button" role="option" tabIndex={-1}
          aria-selected={key === String(value)} ref={element => { items.current[index] = element; }}
          onClick={() => { onChange(key); closeAndFocus(); }}>
          <span>{title}</span>{key === String(value) && <Check size={15} aria-hidden="true" />}
        </button>)}
      </div>}
    </div>
  </div>;
}
