import { TextInput } from '@mantine/core';

/** The field a pairing code is typed into. */
export function PairCodeInput({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <TextInput
      label="Code"
      value={value}
      onChange={(event) => {
        onChange(event.currentTarget.value);
      }}
      autoCapitalize="characters"
      autoComplete="off"
      spellCheck={false}
      styles={{ input: { letterSpacing: '0.2em', fontVariantNumeric: 'tabular-nums' } }}
    />
  );
}
