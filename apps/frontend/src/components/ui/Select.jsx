import { Children, isValidElement, useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Dropdown } from "./Dropdown";

function optionsFrom(children, group = "") {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    if (child.type !== "option") return optionsFrom(child.props.children, child.props.label || group);
    const contents = child.props.children;
    const label = child.props.label || Children.toArray(contents).filter((item) => typeof item !== "object").join("");
    return [{
      value: String(child.props.value ?? label), label, contents, group,
      disabled: child.props.disabled === true, hint: child.props.title, meta: child.props["data-meta"],
    }];
  });
}

export default function Select({
  label, hint, error, id: providedId, className = "", wrapperClassName = "", children,
  name, value, defaultValue, disabled, required, onChange, ...props
}) {
  const autoId = useId();
  const id = providedId || autoId;
  const anchor = useRef(null);
  const searchRef = useRef(null);
  const [popupAnchor, setPopupAnchor] = useState(null);
  const open = Boolean(popupAnchor);
  const [needle, setNeedle] = useState("");
  const [active, setActive] = useState(0);
  const [own, setOwn] = useState(defaultValue == null ? null : String(defaultValue));
  const options = optionsFrom(children);
  const selected = options.find((option) => option.value === String(value ?? own)) || options[0];
  const shown = options.filter((option) => [option.label, option.meta, option.group].join(" ").toLowerCase().includes(needle.toLowerCase()));
  const listId = id + "-options";
  const canSearch = options.length > 6;

  const close = useCallback(() => { setPopupAnchor(null); setNeedle(""); }, []);
  function expand(last = false) {
    const index = options.findIndex((option) => option === selected && !option.disabled);
    const enabled = options.flatMap((option, i) => option.disabled ? [] : [i]);
    setActive(last ? enabled.at(-1) ?? 0 : index >= 0 ? index : enabled[0] ?? 0);
    setPopupAnchor(anchor.current);
  }
  function choose(option) {
    if (!option || option.disabled) return;
    if (value === undefined) setOwn(option.value);
    if (selected?.value !== option.value) {
      const target = { value: option.value, name, id };
      onChange?.({ target, currentTarget: target });
    }
    close();
    anchor.current?.focus();
  }

  useEffect(() => {
    const form = anchor.current?.form;
    if (!form || value !== undefined) return undefined;
    const reset = () => setOwn(defaultValue == null ? null : String(defaultValue));
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [value, defaultValue]);

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (open) document.getElementById(listId + "-" + active)?.scrollIntoView({ block: "nearest" });
  }, [open, listId, active]);

  function keyboard(event) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      anchor.current?.focus();
    } else if (event.key === "Tab" && open) {
      close();
      anchor.current?.focus();
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) { expand(event.key === "End" || event.key === "ArrowUp"); return; }
      const enabled = shown.flatMap((option, i) => option.disabled ? [] : [i]);
      if (!enabled.length) return;
      const at = enabled.indexOf(active);
      setActive(event.key === "Home" ? enabled[0] : event.key === "End" ? enabled.at(-1)
        : event.key === "ArrowDown" ? enabled[(at + 1) % enabled.length]
          : enabled[at < 0 ? enabled.length - 1 : (at - 1 + enabled.length) % enabled.length]);
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      choose(shown[active] || shown.find((option) => !option.disabled));
    }
  }

  return (
    <div className={"flex min-w-0 flex-col gap-1.5 " + wrapperClassName}>
      {label && <label id={id + "-label"} htmlFor={id} className="text-xs font-medium text-secondary">{label}</label>}
      {name && <input type="hidden" name={name} value={selected?.value || ""} disabled={disabled} />}
      <button {...props} type="button" role="combobox" id={id} ref={anchor} disabled={disabled}
        aria-expanded={open} aria-controls={listId} aria-required={Boolean(required)} aria-invalid={Boolean(error)}
        aria-labelledby={label ? id + "-label" : undefined}
        aria-activedescendant={open && shown[active] ? listId + "-" + active : undefined}
        onClick={() => open ? close() : expand()} onKeyDown={keyboard}
        className={"select-control flex items-center justify-between gap-2 px-3 text-left disabled:opacity-50 " + className}>
        <span className="truncate">{selected?.contents ?? "Select"}</span>
        <ChevronDown size={15} className="shrink-0 text-muted" aria-hidden="true" />
      </button>
      {open && (
        <Dropdown anchor={popupAnchor} onClose={close} onKeyDown={keyboard}>
          {canSearch && <input ref={searchRef} value={needle} aria-label={label ? "Search " + label : "Search options"}
            aria-controls={listId} aria-activedescendant={shown[active] ? listId + "-" + active : undefined}
            placeholder="Search" className="form-control mb-1 w-full"
            onChange={(event) => { setNeedle(event.target.value); setActive(0); }} />}
          <div id={listId} role="listbox" aria-label={label || props["aria-label"] || "Options"}>
            {shown.map((option, index) => (
              <div key={option.value + index}>
                {option.group && shown[index - 1]?.group !== option.group && (
                  <div className="px-2 py-1 text-xs font-medium text-muted">{option.group}</div>
                )}
                <div id={listId + "-" + index} role="option" aria-selected={option.value === selected?.value}
                  aria-disabled={option.disabled} title={option.hint} onPointerMove={() => !option.disabled && setActive(index)}
                  onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)}
                  className={"flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-sm " +
                    (option.disabled ? "cursor-default opacity-50" : index === active ? "bg-subtle" : "")}>
                  <span className="min-w-0 break-words">{option.contents}{option.meta && <small className="ml-2 text-xs text-muted">{option.meta}</small>}</span>
                  {option.value === selected?.value && <Check size={14} className="shrink-0" aria-hidden="true" />}
                </div>
              </div>
            ))}
            {!shown.length && <p className="px-2 py-2 text-sm text-muted">No options</p>}
          </div>
        </Dropdown>
      )}
      {hint && !error && <span className="text-xs text-muted">{hint}</span>}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
