import type { ChatId } from '@10db/contracts';
import { UnstyledButton } from '@mantine/core';
import classes from './nested.module.css';
import { useOpenSessionNotice } from './open-session';

/** "Parent /" before a nested session's title; the parent's name opens it, closed or archived too. */
export function ParentLink({ chatId, title }: { readonly chatId: ChatId; readonly title: string }) {
  const { open, notice } = useOpenSessionNotice();
  return (
    <>
      <UnstyledButton
        className={classes['parent']}
        title={title}
        onClick={() => {
          open(chatId);
        }}
      >
        {title}
      </UnstyledButton>
      <span aria-hidden="true" className={classes['slash']}>
        /
      </span>
      {notice}
    </>
  );
}
