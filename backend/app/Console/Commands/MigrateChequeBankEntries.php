<?php

namespace App\Console\Commands;

use App\Models\TBankEntry;
use App\Models\TSupCheque;
use App\Models\User;
use App\Services\AccountingService;
use App\Services\ChequeEntryService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Banking redesign data fix (safe to run again):
 *
 *  1. Bank entries get the right type from their accounts. Cleared supplier cheques were
 *     saved as "deposit" although they took money out of the bank.
 *  2. Cheque rows are tagged with source_type / source_ref.
 *  3. Supplier cheques still pending get their bank withdrawal on the cheque date
 *     (SUP-CHQ-{id}-WDL), the way new cheques are recorded now. Cheques already cleared keep
 *     their clearing entry, so nothing is counted twice.
 *
 *   php artisan banking:migrate-cheques            # apply
 *   php artisan banking:migrate-cheques --dry-run  # only report
 */
class MigrateChequeBankEntries extends Command
{
    protected $signature = 'banking:migrate-cheques {--dry-run : Report what would change without writing}';

    protected $description = 'Fix bank entry types and record withdrawals for pending supplier cheques';

    public function handle(ChequeEntryService $chequeEntryService): int
    {
        $dry = (bool) $this->option('dry-run');
        $bank = AccountingService::BANK;

        $wrongOut = DB::table('t_bank_entries')
            ->where('crcode', $bank)->where('drcode', '!=', $bank)
            ->where('entry_type', '!=', TBankEntry::TYPE_WITHDRAWAL);
        $wrongIn = DB::table('t_bank_entries')
            ->where('drcode', $bank)->where('crcode', '!=', $bank)
            ->where('entry_type', '!=', TBankEntry::TYPE_DEPOSIT);
        $this->info('Entries to mark as withdrawal: '.(clone $wrongOut)->count());
        $this->info('Entries to mark as deposit: '.(clone $wrongIn)->count());

        $pending = TSupCheque::query()
            ->where('status', 'pending')
            ->whereNotNull('source_bank_detail_id')
            ->get()
            ->reject(fn (TSupCheque $cheque) => DB::table('t_bank_entries')
                ->whereIn('invoice_no', ["SUP-CHQ-{$cheque->id}-WDL", "SUP-CHQ-{$cheque->id}-PASS"])
                ->exists());
        $this->info('Pending supplier cheques needing a bank withdrawal: '.$pending->count());

        if ($dry) {
            return self::SUCCESS;
        }

        DB::transaction(function () use ($wrongOut, $wrongIn, $pending, $chequeEntryService) {
            $wrongOut->update(['entry_type' => TBankEntry::TYPE_WITHDRAWAL]);
            $wrongIn->update(['entry_type' => TBankEntry::TYPE_DEPOSIT]);

            foreach (['SUP-CHQ-' => TBankEntry::SOURCE_SUPPLIER_CHEQUE, 'CUS-CHQ-' => TBankEntry::SOURCE_CUSTOMER_CHEQUE] as $prefix => $source) {
                DB::table('t_bank_entries')
                    ->where('invoice_no', 'like', $prefix.'%')
                    ->where(fn ($q) => $q->whereNull('source_type')->orWhere('source_type', TBankEntry::SOURCE_MANUAL))
                    ->get(['id', 'invoice_no'])
                    ->each(function ($row) use ($prefix, $source) {
                        $id = explode('-', substr($row->invoice_no, strlen($prefix)))[0];
                        DB::table('t_bank_entries')->where('id', $row->id)->update([
                            'source_type' => $source,
                            'source_ref' => $id,
                        ]);
                    });
            }

            foreach ($pending as $cheque) {
                $user = new User;
                $user->username = $cheque->UID ?: 'system';
                $user->BC = $cheque->BC;
                $chequeEntryService->recordSupplierWithdrawal($cheque, $user);
            }
        });

        $this->info('Done.');

        return self::SUCCESS;
    }
}
