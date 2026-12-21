export type ConfirmRequest = {
  title: string;
  text: string;
  actionLabel?: string;
  run: () => Promise<void>;
};
