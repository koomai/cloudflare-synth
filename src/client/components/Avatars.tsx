import { providerColor, initialsOf } from "../lib/providers";

export function ProviderDot({ provider, size = 18 }: { provider: string; size?: number }) {
  return (
    <span
      className="inline-flex flex-none items-center justify-center rounded-full font-semibold text-white"
      style={{
        width: size,
        height: size,
        background: providerColor(provider),
        fontSize: size * 0.5,
      }}
      title={provider}
    >
      {initialsOf(provider)}
    </span>
  );
}

export function AvatarStack({ providers, size = 22 }: { providers: string[]; size?: number }) {
  return (
    <span className="inline-flex items-center">
      {providers.map((p, i) => (
        <span
          key={`${p}-${i}`}
          className="rounded-full ring-2 ring-kumo-base"
          style={{ marginLeft: i === 0 ? 0 : -size * 0.32, zIndex: providers.length - i }}
        >
          <ProviderDot provider={p} size={size} />
        </span>
      ))}
    </span>
  );
}
