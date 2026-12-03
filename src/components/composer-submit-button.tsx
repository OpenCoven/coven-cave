import { Button } from "@opencoven/ui/components/ui/button";
import { Icon } from "@/lib/icon";

type Props = {
  "aria-label": string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  showLabel?: boolean;
};

export function ComposerSubmitButton({ "aria-label": label, title, onClick, disabled, loading, showLabel }: Props) {
  return (
    <Button
      type="button"
      variant="primary"
      size={showLabel ? "default" : "icon"}
      className="cave-composer-send"
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={label}
      title={title}
      onClick={onClick}
    >
      {showLabel && <span className="first-chat-send-label">{label}</span>}
      {loading
        ? <span aria-hidden="true" className="ui-btn-spinner is-visible" />
        : <Icon name="ph:arrow-up-bold" width="var(--icon-md)" aria-hidden />}
    </Button>
  );
}
