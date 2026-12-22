import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link2 } from './icons';
import { api, errorMessage } from '../lib/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Notice,
} from './ui';
import Select from './select';

const authOptions = [
  { value: 'oauth', label: 'Sign in through your browser' },
  { value: 'bearer', label: 'Access token' },
  { value: 'x-api-key', label: 'API key' },
];

const modes = [
  { value: 'address', label: 'A server address' },
  { value: 'program', label: 'A program on this computer' },
];

// The exact command line the engine will run, shown before anything starts.
function commandLine(command: string, args: string) {
  const parts = [command, ...args.split('\n')].map((part) => part.trim()).filter(Boolean);
  return parts
    .map((part) => (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(part) ? part : `"${part}"`))
    .join(' ');
}

export function ManualMcpDialog({
  onClose,
  onCreated,
  returnFocus,
}: {
  onClose(): void;
  onCreated(id: string): void;
  returnFocus(): HTMLElement | null;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [auth, setAuth] = useState('oauth');
  const [mode, setMode] = useState('address');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [cwd, setCwd] = useState('');
  const request = useRef<AbortController | null>(null);
  const continuing = useRef(false);
  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const values = new FormData(event.currentTarget);
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setError('');
    try {
      const body =
        mode === 'program'
          ? {
              name: String(values.get('name') ?? ''),
              command: String(values.get('command') ?? '').trim(),
              args: String(values.get('args') ?? '')
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean),
              ...(String(values.get('cwd') ?? '').trim()
                ? { cwd: String(values.get('cwd')).trim() }
                : {}),
            }
          : Object.fromEntries(values);
      const result = await api<{ id: string }>('/api/apps/mcp', {
        method: 'POST',
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      continuing.current = true;
      onCreated(result.id);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        className="app-discovery-dialog"
        aria-busy={saving}
        finalFocus={() => (continuing.current ? false : (returnFocus() ?? false))}
      >
        <div className="app-discovery-heading">
          <span className="app-discovery-logo">
            <Link2 size={24} aria-hidden="true" />
          </span>
          <div>
            <DialogTitle>Connect an MCP server</DialogTitle>
            <DialogDescription>Add a server to use its tools in Nod.</DialogDescription>
          </div>
        </div>
        <form onSubmit={(event) => void submit(event)} autoComplete="off">
          <Field label="Name">
            <Input
              name="name"
              placeholder="My workspace"
              required
              maxLength={80}
              disabled={saving}
            />
          </Field>
          <Field label="Connect to">
            <Select
              className="input"
              name="mode"
              options={modes}
              value={mode}
              onValueChange={setMode}
              disabled={saving}
            />
          </Field>
          {mode === 'address' ? (
            <>
              <Field label="Server URL">
                <Input
                  name="endpoint"
                  placeholder="https://example.com/mcp"
                  required
                  maxLength={2048}
                  spellCheck={false}
                  disabled={saving}
                />
              </Field>
              <Field label="Authentication">
                <Select
                  className="input"
                  name="auth"
                  options={authOptions}
                  value={auth}
                  onValueChange={setAuth}
                  disabled={saving}
                />
              </Field>
            </>
          ) : (
            <>
              <Field label="Program">
                <Input
                  name="command"
                  placeholder="C:\Program Files\OpenSCAD\openscad.exe"
                  required
                  maxLength={2048}
                  spellCheck={false}
                  value={command}
                  onChange={(event) => setCommand(event.target.value)}
                  disabled={saving}
                />
              </Field>
              <Field label="Arguments, one per line">
                <textarea
                  className="input"
                  name="args"
                  rows={4}
                  spellCheck={false}
                  value={args}
                  onChange={(event) => setArgs(event.target.value)}
                  disabled={saving}
                />
              </Field>
              <Field label="Working folder (optional)">
                <Input
                  name="cwd"
                  maxLength={2048}
                  spellCheck={false}
                  value={cwd}
                  onChange={(event) => setCwd(event.target.value)}
                  disabled={saving}
                />
              </Field>
              <Notice>
                Nod will run this command on your computer when it uses this server, and
                nothing runs until you press Continue:
                <br />
                <code>{commandLine(command, args) || 'Nothing yet.'}</code>
              </Notice>
            </>
          )}
          {error && <Notice>{error}</Notice>}
          <Button type="submit" disabled={saving}>
            {saving ? 'Checking server…' : 'Continue'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
