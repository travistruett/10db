import { Box, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { BriefField } from './brief-values';
import classes from './topic-form.module.css';
import type { TopicForm } from './use-topic-form';

/** A field that is outlined for a moment when the assistant writes it, with the problem the form found on it. */
export function Field({
  form,
  name,
  children,
}: {
  readonly form: TopicForm;
  readonly name: BriefField;
  readonly children: ReactNode;
}) {
  return (
    <Box className={classes['field']} data-changed={form.changed.has(name) ? '' : undefined}>
      {children}
      {form.problems[name] === undefined ? null : (
        <Text size="xs" c="red" mt={4} role="alert">
          {form.problems[name]}
        </Text>
      )}
    </Box>
  );
}
