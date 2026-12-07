import { useEffect, useRef, useState } from "react";
import { type Advisory, type AgentInfo, type AgentJob, cityApi } from "../lib/city";
import { Panel, Pill } from "./ui";

const EXAMPLES: Record<string, string> = {
  traffic: "Where is traffic worst right now, and what do you suggest?",
  parking: "Which parking areas are filling up, and where should drivers be guided?",
  signage: "Which suggested signs on Avenue Bir Anzaren should be checked on site first?",
  planner: "Where do most people live, and which roads look too small for that?",
};

/** AI assistant (Claude + MCP tools) and the advisory board. Advisory only: nothing here actuates. */
export function AgentPanel() {
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [role, setRole] = useState("traffic");
  const [question, setQuestion] = useState(EXAMPLES.traffic!);
  const [job, setJob] = useState<AgentJob | null>(null);
  const [board, setBoard] = useState<Advisory[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    cityApi.agents().then(setInfo, (e: unknown) => setErr(String(e)));
    const load = () => cityApi.advisories().then(setBoard, () => undefined);
    load();
    const t = window.setInterval(load, 4000);
    return () => {
      window.clearInterval(t);
      window.clearInterval(timer.current);
    };
  }, []);

  const ask = async () => {
    setErr(null);
    try {
      const { id } = await cityApi.ask(question, role);
      window.clearInterval(timer.current);
      const poll = async () => {
        const j = await cityApi.job(id);
        setJob(j);
        if (j.status !== "running") window.clearInterval(timer.current);
      };
      await poll();
      timer.current = window.setInterval(() => void poll(), 1000);
    } catch (e) {
      setErr(String(e));
    }
  };

  const running = job?.status === "running";
  const keyMissing = info ? info.credentials.startsWith("not set") : false;
  return (
    <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
      <Panel
        title="AI assistant (Claude + MCP tools)"
        aside={
          <span className="flex items-center gap-2">
            {info && <Pill tone="muted">{info.model}</Pill>}
            <Pill tone="info">advisory only</Pill>
          </span>
        }
      >
        {keyMissing && (
          <p className="mb-2 rounded border border-amber-800 bg-amber-950/50 p-2 text-xs text-amber-200">
            No Anthropic API key is set. Create a file named <code>.env</code> in the project folder with the line{" "}
            <code>ANTHROPIC_API_KEY=your-key</code>, then restart with <code>python tools/tazyn.py stop</code> and{" "}
            <code>dev</code>.
          </p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Agent
            <select
              className="ctl"
              value={role}
              onChange={(e) => {
                setRole(e.target.value);
                setQuestion(EXAMPLES[e.target.value] ?? "");
              }}
            >
              {Object.entries(info?.roles ?? { traffic: "Traffic analyst" }).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs text-slate-400">
            Question
            <textarea className="ctl min-h-14" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={2000} />
          </label>
          <button className="btn btn-primary" disabled={running || question.trim().length < 3} onClick={() => void ask()}>
            {running ? "Working…" : "Ask"}
          </button>
        </div>
        {err && (
          <p role="alert" className="mt-2 text-xs text-red-300">
            {err}
          </p>
        )}
        {job && (
          <div className="mt-3 text-sm" aria-live="polite">
            <ol className="flex flex-col gap-1 text-xs text-slate-400">
              {job.steps.map((s, i) => (
                <li key={i}>
                  {s.type === "server" && (
                    <>
                      connected MCP server <span className="font-mono text-slate-300">{s.name}</span> ({s.tools} tools)
                    </>
                  )}
                  {s.type === "tool" && (
                    <>
                      called <span className="font-mono text-sky-300">{s.name}</span>
                      {Object.keys(s.input).length > 0 && <span className="font-mono"> {JSON.stringify(s.input)}</span>}
                    </>
                  )}
                  {s.type === "note" && <span className="italic">{s.text}</span>}
                </li>
              ))}
            </ol>
            {job.status === "error" && (
              <p role="alert" className="mt-2 rounded border border-red-800 bg-red-950/50 p-2 text-xs text-red-200">
                {job.error}
              </p>
            )}
            {job.status === "refused" && <p className="mt-2 text-xs text-amber-300">The model declined this request.</p>}
            {job.answer && <p className="mt-2 whitespace-pre-wrap rounded bg-slate-950/60 p-3 text-slate-100">{job.answer}</p>}
            {job.status === "done" && job.usage && (
              <p className="mt-1 text-[11px] text-slate-500">
                {job.model} · {job.seconds} s · {job.usage.input_tokens + job.usage.cache_read_input_tokens} tokens in ·{" "}
                {job.usage.output_tokens} out · AI-generated advice on simulated data — verify before acting
              </p>
            )}
          </div>
        )}
        {info && (
          <p className="mt-3 text-[11px] text-slate-500">
            Tools come from MCP servers listed in <code>{info.servers_file}</code> ({info.servers.map((s) => s.name).join(", ")}).
            Add a server there to give the agents new tools. {info.boundary}.
          </p>
        )}
      </Panel>
      <Panel title="Advisory board" aside={<Pill tone="muted">{board.length}</Pill>}>
        {board.length === 0 && <p className="text-xs text-slate-500">No suggestions yet. Ask an agent, and its suggestions appear here.</p>}
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto text-xs">
          {[...board].reverse().map((a) => (
            <li key={a.id} className="rounded border border-slate-800 p-2">
              <p className="flex flex-wrap items-center gap-2">
                <Pill tone={a.category === "incident" ? "bad" : a.category === "parking" ? "info" : "warn"}>{a.category}</Pill>
                <span className="font-semibold text-slate-100">{a.title}</span>
              </p>
              <p className="mt-1 whitespace-pre-wrap text-slate-300">{a.detail}</p>
              <p className="mt-1 text-[11px] text-slate-500">
                {a.place && `${a.place} · `}
                {a.author === "ai-agent" ? "AI agent" : a.author}
                {a.clock && ` · sim ${a.clock}`}
              </p>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
