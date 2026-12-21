import { useEffect, useId, useRef, useState } from "react";
import { themeScriptMaxLength, themeScriptPreviewChannel, themeScriptPreviewPath, themeScriptSample } from "../../../commerce-api/src/theme-script-preview-contract";

type Result = { id: number; success: boolean; text: string };
export function ThemeScriptPreview() {
  const id = useId();
  const frame = useRef<HTMLIFrameElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number>(0);
  const task = useRef<{ id: number; code: string } | null>(null);
  const counter = useRef(0);
  const [request, setRequest] = useState(0);
  const [end, setEnd] = useState<Result>();
  const busy = request > 0 && end?.id !== request;

  useEffect(() => {
    function complete(result: Result) {
      window.clearTimeout(timer.current);
      task.current = null;
      setEnd(result);
    }
    function receive(event: MessageEvent) {
      const current = task.current;
      if (!current || event.source !== frame.current?.contentWindow || event.origin !== "null" || event.data?.channel !== themeScriptPreviewChannel) return;
      if (event.data.type === "ready") {
        frame.current?.contentWindow?.postMessage({ channel: themeScriptPreviewChannel, type: "run", ...current }, "*");
      } else if (event.data.type === "result" && event.data.id === current.id && typeof event.data.text === "string") {
        complete({ id: current.id, success: event.data.success === true, text: event.data.text.slice(0, 500) });
      }
    }
    window.addEventListener("message", receive);
    return () => { window.removeEventListener("message", receive); window.clearTimeout(timer.current); };
  }, []);

  function run() {
    const code = input.current?.value.trim();
    if (!code || code.length > themeScriptMaxLength || busy) return;
    const request = ++counter.current;
    task.current = { id: request, code };
    setRequest(request);
    timer.current = window.setTimeout(() => {
      task.current = null;
      setEnd({ id: request, success: false, text: "The isolated preview did not respond." });
    }, 4000);
  }

  return <details>
    <summary>JavaScript fixture preview</summary>
    <p>Run a script against a sample product. The script returns a string, number, or boolean and stays in this browser tab.</p>
    <label htmlFor={id}>JavaScript preview<textarea id={id} ref={input} rows={5} defaultValue={themeScriptSample} maxLength={themeScriptMaxLength} spellCheck={false} /></label>
    <button type="button" className="secondary" disabled={busy} onClick={run}>{busy ? "Running…" : "Run fixture preview"}</button>
    {busy && <iframe key={request} ref={frame} src={themeScriptPreviewPath} title="Isolated theme script fixture" sandbox="allow-scripts" referrerPolicy="no-referrer" hidden />}
    {end?.id === request && <p role={end.success ? "status" : "alert"}>{end.text}</p>}
  </details>;
}
