import { LinearVia, type LinearReadsDto, type LinearSignInRowDto } from '@10db/contracts';
import { ConnectionTone } from './connection-status';
import { LinearWay } from './linear-ways';

/** How the project reaches Linear, in words: its key when it has one, else its account's sign-in. */
export function linearConnection(
  reads: LinearReadsDto,
  row: LinearSignInRowDto | undefined,
): { readonly tone: ConnectionTone; readonly label: string } | null {
  if (reads.current !== null)
    return {
      tone: ConnectionTone.Works,
      label: `${LinearWay.Key} · ${reads.current.workspaceName}`,
    };
  if (reads.unavailable) return { tone: ConnectionTone.NeedsYou, label: 'Key needs replacing' };
  if (row === undefined) return null;
  if (row.via === LinearVia.Connector)
    return { tone: ConnectionTone.Works, label: LinearWay.SignIn };
  if (row.via === LinearVia.Server && row.signedIn === true)
    return { tone: ConnectionTone.Works, label: LinearWay.SignIn };
  return { tone: ConnectionTone.Off, label: `${LinearWay.SignIn}, not checked yet` };
}
