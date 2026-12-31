import Link from 'next/link';
import type { salesCreateBlockers } from '@/lib/sales-options';

/** What must be set up in a branch before it can sell, with links to do it. */
export function SalesBlockers({ blockers, branch }: { blockers: ReturnType<typeof salesCreateBlockers>; branch: string }) {
  return (
    <>
      <span className="font-semibold">New sales invoices need a few things in {branch} first:</span>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {blockers.map((blocker) => (
          <li key={blocker.key}>
            {blocker.text}{' '}
            {blocker.links.map((link) => (
              <Link key={link.href} href={link.href} className="mr-2 font-semibold underline underline-offset-2">
                {link.label}
              </Link>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}
