import { Badge } from "@cloudflare/kumo/components/badge";
import { Copy, DownloadSimple } from "@phosphor-icons/react";
import { ProviderDot, AvatarStack } from "./Avatars";
import { Markdown } from "./Markdown";

export function SynthesisCard({
  synthesiserLabel,
  synthesiserProvider,
  panelProviders,
  text,
  streaming,
}: {
  synthesiserLabel: string;
  synthesiserProvider: string;
  panelProviders: string[];
  text: string;
  streaming: boolean;
}) {
  function copy() {
    void navigator.clipboard.writeText(text);
  }
  function download() {
    const blob = new Blob([text], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "synthesis.md";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rounded-2xl border border-kumo-line bg-kumo-base shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-kumo-line px-4 py-3">
        <ProviderDot provider={synthesiserProvider} size={22} />
        <span className="font-semibold">{synthesiserLabel}</span>
        <Badge variant="primary">Synthesised</Badge>
        <span className="ml-1">
          <AvatarStack providers={panelProviders} size={20} />
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={copy}
            disabled={!text}
            className="rounded-md p-1.5 text-kumo-subtle hover:bg-kumo-fill disabled:opacity-30"
            title="Copy"
          >
            <Copy size={16} />
          </button>
          <button
            type="button"
            onClick={download}
            disabled={!text}
            className="rounded-md p-1.5 text-kumo-subtle hover:bg-kumo-fill disabled:opacity-30"
            title="Download .md"
          >
            <DownloadSimple size={16} />
          </button>
        </div>
      </div>
      <div className="px-5 py-4 text-[15px]">
        {text ? (
          <Markdown>{text}</Markdown>
        ) : (
          <div className="text-sm text-kumo-subtle">Synthesising the answer…</div>
        )}
        {streaming && text && (
          <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-kumo-default align-middle" />
        )}
      </div>
    </div>
  );
}
