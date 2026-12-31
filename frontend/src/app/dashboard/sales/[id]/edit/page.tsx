'use client';

import { useParams } from 'next/navigation';
import { EditSalesInvoicePage } from '@/components/sales/sales-form-pages';

export default function EditSalesPage() {
  const { id } = useParams<{ id: string }>();
  return <EditSalesInvoicePage key={id} id={id} />;
}
