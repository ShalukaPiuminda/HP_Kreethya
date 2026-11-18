import { toLocalMobile } from '@/components/mobile-input';

type SearchableCustomer = {
  Code?: string | null;
  NIC?: string | null;
  phone?: string | null;
};

/**
 * Extra text a customer picker can be searched by: code, NIC and phone.
 * The phone is indexed as stored, as digits only and in local 07XXXXXXXX form,
 * so "+94 77 123 4567", "0771234567" and "771234567" all find the same customer.
 */
export function customerKeywords(customer: SearchableCustomer): string {
  const phone = customer.phone ?? '';
  const digits = phone.replace(/\D+/g, '');
  return [customer.Code, customer.NIC, phone, digits, toLocalMobile(phone)]
    .filter((part) => part && String(part).trim() !== '')
    .join(' ');
}

/** Second line shown under the customer name: NIC · phone. */
export function customerDetail(customer: SearchableCustomer): string | undefined {
  const parts = [customer.NIC, customer.phone].filter((part) => part && String(part).trim() !== '');
  return parts.length ? parts.join(' · ') : undefined;
}
