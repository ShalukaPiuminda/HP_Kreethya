import { PackageX } from 'lucide-react';
import { Badge } from '@/components/invoice-form-ui';

/** Shown on a sale line when the chosen batch / serial is a repossessed (seized) unit being sold again. */
export function SeizedLineBadge({ seizureNos }: { seizureNos: string[] }) {
  if (seizureNos.length === 0) return null;

  return (
    <span title="Repossessed from an HP customer and re-valued into stock">
      <Badge icon={PackageX} tone="rose">Seized item · {seizureNos.join(', ')}</Badge>
    </span>
  );
}
