/** The hook round trip report (GUIDE-16). Not written yet. */
export interface RoundTripOptions {
  readonly samples: number;
  readonly onHost?: (host: { readonly pid: number; readonly dir: string }) => void;
}

export function measureHookRoundTrip(_options: RoundTripOptions): Promise<unknown> {
  return Promise.resolve({});
}
