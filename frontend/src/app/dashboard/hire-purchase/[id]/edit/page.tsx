'use client';

import { useParams } from 'next/navigation';
import { EditAgreementPage } from '@/components/hp/hp-form-pages';

export default function EditHirePurchasePage() {
  const { id } = useParams<{ id: string }>();
  return <EditAgreementPage key={id} id={id} />;
}
