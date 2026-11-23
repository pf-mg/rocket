import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

type Model = { providerID: string; id: string; name?: string };
type Session = { id: string; title?: string; legacy?: boolean };
type Message = { id: string; role?: string; text?: string; content?: { type: string; text?: string }[] };
export type SandboxBridge = {
  models(): Promise<Model[]>;
  sessions(): Promise<Session[]>;
  importFile(): Promise<{ name: string; fileName: string; bytes: number } | null>;
  exportFile(name: string): Promise<{ fileName: string; bytes: number } | null>;
  importLegacy?(): Promise<{ imported: number; skipped: number; limited: boolean; firstId: string | null }>;
  create(model: Model): Promise<Session>;
  messages(id: string): Promise<Message[]>;
  prompt(id: string, text: string): Promise<unknown>;
};

export function SandboxRoot({ bridge }: { bridge: SandboxBridge }) {
  const [models, setModels] = useState<Model[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [model, setModel] = useState("");
  const [session, setSession] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [exportName, setExportName] = useState("");
  const readOnly = sessions.some(item => item.id === session && item.legacy);
  const modelKey = (item: Model) => JSON.stringify([item.providerID, item.id]);

  useEffect(() => {
    let active = true;
    void Promise.all([bridge.models(), bridge.sessions()]).then(([available, saved]) => {
      if (!active) return;
      setModels(available);
      setSessions(saved);
      if (available[0]) setModel(modelKey(available[0]));
      if (saved[0]) setSession(saved[0].id);
    }, () => { if (active) setError("Não foi possível abrir o sandbox."); });
    return () => { active = false; };
  }, [bridge]);

  useEffect(() => {
    setMessages([]);
    if (!session) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const result = await bridge.messages(session);
        if (active) setMessages(result);
      } catch {
        if (active) setError("Não foi possível atualizar a sessão.");
      } finally {
        if (active) timer = setTimeout(() => { void refresh(); }, 1000);
      }
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [bridge, session]);

  const create = async () => {
    const selected = models.find(item => modelKey(item) === model);
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      const item = await bridge.create(selected);
      setSessions(previous => [item, ...previous]);
      setSession(item.id);
    } catch { setError("Não foi possível criar a sessão."); }
    finally { setBusy(false); }
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!session || readOnly || !text.trim() || busy) return;
    setBusy(true);
    setError("");
    try { await bridge.prompt(session, text); setText(""); }
    catch { setError("Não foi possível enviar a mensagem."); }
    finally { setBusy(false); }
  };

  const importLegacy = async () => {
    if (busy || !bridge.importLegacy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge.importLegacy();
      setSessions(await bridge.sessions());
      if (result.firstId) setSession(result.firstId);
      const summary = result.imported === 1 ? "Uma sessão importada." : result.imported > 1
        ? `${result.imported} sessões importadas.`
        : result.firstId ? "As sessões deste lote já foram importadas." : "Nenhuma sessão disponível para importação.";
      setNotice([summary, result.skipped ? `${result.skipped} sem texto importável ou acima do limite.` : "",
        result.limited ? "Foram avaliadas as 100 sessões mais recentes." : ""].filter(Boolean).join(" "));
    } catch { setError("Não foi possível importar as sessões legadas."); }
    finally { setBusy(false); }
  };

  const transferFile = async (operation: "import" | "export") => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (operation === "import") {
        const imported = await bridge.importFile();
        if (imported) {
          setExportName(imported.name);
          setNotice(`${imported.fileName} importado como /mnt/${imported.name}.`);
        }
      } else {
        const exported = await bridge.exportFile(exportName);
        if (exported) setNotice(`${exported.fileName} exportado (${exported.bytes} bytes).`);
      }
    } catch (failure) {
      const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "") : "";
      setError(message || "Não foi possível transferir o arquivo.");
    } finally { setBusy(false); }
  };

  return <main className="min-h-screen bg-background text-foreground">
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10">
      <header className="border-b pb-4">
        <h1 className="text-2xl font-semibold">Rocket</h1>
        <p className="text-muted-foreground">Sandbox obrigatório</p>
      </header>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">Modelo
          <select id="sandbox-model" className="rounded-md border bg-background px-2 py-2" value={model} onChange={event => setModel(event.target.value)}>
            {models.map(item => <option key={modelKey(item)} value={modelKey(item)}>{item.name ?? item.id}</option>)}
          </select>
        </label>
        <Button id="sandbox-create" type="button" disabled={busy || !model} onClick={() => { void create(); }}>Nova sessão</Button>
        {bridge.importLegacy && <Button type="button" variant="outline" disabled={busy} onClick={() => { void importLegacy(); }}>Importar sessões legadas</Button>}
        <label className="grid gap-1 text-sm">Sessão
          <select id="sandbox-session" className="rounded-md border bg-background px-2 py-2" value={session} onChange={event => setSession(event.target.value)}>
            <option value="">Selecione uma sessão</option>
            {sessions.map(item => <option key={item.id} value={item.id}>{item.title || item.id}{item.legacy ? " · Legada" : ""}</option>)}
          </select>
        </label>
      </div>
      <section className="grid gap-2 border-y py-3" aria-label="Transferência de arquivos">
        <p className="text-sm text-muted-foreground">Arquivos em /mnt · até 64 KiB por arquivo</p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void transferFile("export"); }}>
          <Button type="button" variant="outline" disabled={busy} onClick={() => { void transferFile("import"); }}>Importar arquivo</Button>
          <label className="grid flex-1 gap-1 text-sm" htmlFor="sandbox-export-name">
            Nome do arquivo em /mnt
            <input id="sandbox-export-name" className="rounded-md border bg-background px-2 py-2"
              value={exportName} onChange={event => setExportName(event.target.value)} maxLength={255} />
          </label>
          <Button type="submit" variant="outline" disabled={busy || !exportName.trim()}>Exportar arquivo</Button>
        </form>
      </section>
      <p role="status" className="text-destructive">{error}</p>
      {notice && <p role="status">{notice}</p>}
      <ol id="sandbox-messages" aria-label="Mensagens" className="min-h-36 space-y-4">
        {messages.map(message => {
          const content = message.content?.filter(part => part.type === "text").map(part => part.text).join("\n") || message.text;
          return content ? <li key={message.id} className="whitespace-pre-wrap break-words rounded-md border p-3">{content}</li> : null;
        })}
      </ol>
      {readOnly ? <p className="text-muted-foreground">Sessão legada importada. Somente leitura.</p> : <form className="grid gap-2" id="sandbox-prompt" onSubmit={send}>
        <label htmlFor="sandbox-text">Mensagem</label>
        <textarea id="sandbox-text" className="min-h-24 rounded-md border bg-background p-3" value={text} onChange={event => setText(event.target.value)} required />
        <Button type="submit" className="justify-self-start" disabled={!session || busy || !text.trim()}>Enviar</Button>
      </form>}
    </div>
  </main>;
}
