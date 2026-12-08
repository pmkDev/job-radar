interface NumberFieldProps {
  label: string;
  value: number | undefined;
  placeholder: string;
  min: number;
  max: number | undefined;
  onCommit: (value: number | undefined) => void;
  onInvalid: () => void;
}

/** A whole number; empty means "the default". A number out of range is rejected: the field shows the stored value again. */
export function NumberField({ label, value, placeholder, min, max, onCommit, onInvalid }: NumberFieldProps) {
  const change = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const typed = input.value.trim();
    if (typed === "") return onCommit(undefined);
    const number = Number(typed);
    if (!Number.isInteger(number) || number < min || (max !== undefined && number > max)) {
      // The rejected text must not look like the stored setting.
      input.value = value === undefined ? "" : String(value);
      return onInvalid();
    }
    onCommit(number);
  };
  return <input type="number" aria-label={label} min={min} {...(max === undefined ? {} : { max })} placeholder={placeholder} value={value ?? ""} onChange={change} />;
}
