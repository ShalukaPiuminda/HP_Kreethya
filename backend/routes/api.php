<?php

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API Routes
|--------------------------------------------------------------------------
|
| Here is where you can register API routes for your application. These
| routes are loaded by the RouteServiceProvider and all of them will
| be assigned to the "api" middleware group. Make something great!
|
*/

// Health check
Route::get('/health', function () {
    return response()->json(['status' => 'ok', 'version' => '1.0.0']);
});

// Public routes
Route::post('/v1/login', [App\Http\Controllers\Api\V1\Auth\AuthController::class, 'login'])
    ->middleware('throttle:5,1');

// Protected routes
Route::middleware('auth:sanctum')->group(function () {
    // Auth
    Route::post('/v1/logout', [App\Http\Controllers\Api\V1\Auth\AuthController::class, 'logout']);
    Route::get('/v1/user', [App\Http\Controllers\Api\V1\Auth\AuthController::class, 'user']);
    Route::post('/v1/switch-branch', [App\Http\Controllers\Api\V1\Auth\AuthController::class, 'switchBranch'])
        ->middleware('throttle:30,1');
    Route::get('/v1/features', [App\Http\Controllers\Api\V1\DeveloperController::class, 'enabledFeatures']);
    Route::get('/v1/print-settings', [App\Http\Controllers\Api\V1\DeveloperController::class, 'printSettings']);
    Route::get('/v1/print-designs/{document}', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'active']);

    Route::prefix('v1/print-designer')->middleware(['feature:print_designer', 'role.permission:print-designer,can_update'])->group(function () {
        Route::get('/', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'index']);
        Route::get('/{document}', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'show']);
        Route::put('/{document}', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'update']);
        Route::delete('/{document}', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'destroy'])
            ->middleware('role.permission:print-designer,can_delete');
    });

    // Number Formats: user-defined agreement / invoice numbering (no format = standard numbering)
    Route::prefix('v1/number-formats')->middleware('feature:number_formats')->group(function () {
        Route::get('/', [App\Http\Controllers\Api\V1\DocumentNumberFormatController::class, 'index'])
            ->middleware('role.permission:number-format,can_read');
        Route::post('/{document}/preview', [App\Http\Controllers\Api\V1\DocumentNumberFormatController::class, 'preview'])
            ->middleware('role.permission:number-format,can_read');
        Route::put('/{document}', [App\Http\Controllers\Api\V1\DocumentNumberFormatController::class, 'update'])
            ->middleware('role.permission:number-format,can_update');
        Route::delete('/{document}', [App\Http\Controllers\Api\V1\DocumentNumberFormatController::class, 'destroy'])
            ->middleware('role.permission:number-format,can_delete');
    });

    // Push notification device tokens
    Route::post('/v1/device-tokens', [App\Http\Controllers\Api\V1\DeviceTokenController::class, 'store']);
    Route::delete('/v1/device-tokens', [App\Http\Controllers\Api\V1\DeviceTokenController::class, 'destroy']);

    // Universal search (Ctrl+K palette); each result group checks its own module permission.
    Route::get('/v1/search', [App\Http\Controllers\Api\V1\GlobalSearchController::class, 'index'])
        ->middleware('throttle:120,1');

    // In-app notification history
    Route::get('/v1/notifications', [App\Http\Controllers\Api\V1\NotificationController::class, 'index']);
    Route::get('/v1/notifications/unread-count', [App\Http\Controllers\Api\V1\NotificationController::class, 'unreadCount']);
    Route::post('/v1/notifications/read-all', [App\Http\Controllers\Api\V1\NotificationController::class, 'markAllRead']);
    Route::post('/v1/notifications/{notification}/read', [App\Http\Controllers\Api\V1\NotificationController::class, 'markRead']);

    // Help desk: support requests forwarded to the vendor's Task Manager
    Route::get('/v1/help-desk/announcements', [App\Http\Controllers\Api\V1\HelpDeskController::class, 'announcements'])
        ->middleware('role.permission:help-desk,can_read');
    Route::post('/v1/help-desk/announcements/{id}/read', [App\Http\Controllers\Api\V1\HelpDeskController::class, 'readAnnouncement'])
        ->whereNumber('id')->middleware('role.permission:help-desk,can_read');
    Route::get('/v1/help-desk/meta', [App\Http\Controllers\Api\V1\HelpDeskController::class, 'meta'])
        ->middleware('role.permission:help-desk,can_read');
    Route::get('/v1/help-desk/requests', [App\Http\Controllers\Api\V1\HelpDeskController::class, 'index'])
        ->middleware('role.permission:help-desk,can_read');
    Route::get('/v1/help-desk/requests/{id}', [App\Http\Controllers\Api\V1\HelpDeskController::class, 'show'])
        ->whereNumber('id')
        ->middleware('role.permission:help-desk,can_read');
    Route::post('/v1/help-desk/requests', [App\Http\Controllers\Api\V1\HelpDeskController::class, 'store'])
        ->middleware(['role.permission:help-desk,can_create', 'throttle:10,1']);

    // Developer (vendor) controls: paid features & SMS setup
    Route::middleware('developer')->group(function () {
        Route::get('/v1/developer/features', [App\Http\Controllers\Api\V1\DeveloperController::class, 'features']);
        Route::put('/v1/developer/features/sms/client-setup', [App\Http\Controllers\Api\V1\DeveloperController::class, 'updateSmsClientSetup']);
        Route::put('/v1/developer/features/{key}', [App\Http\Controllers\Api\V1\DeveloperController::class, 'updateFeature']);
        Route::put('/v1/developer/print-settings', [App\Http\Controllers\Api\V1\DeveloperController::class, 'updatePrintSettings']);
        Route::get('/v1/developer/print-designs', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'index']);
        Route::get('/v1/developer/print-designs/{document}', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'show']);
        Route::put('/v1/developer/print-designs/{document}', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'update']);
        Route::delete('/v1/developer/print-designs/{document}', [App\Http\Controllers\Api\V1\PrintDesignController::class, 'destroy']);
        Route::get('/v1/developer/sms-settings', [App\Http\Controllers\Api\V1\DeveloperController::class, 'smsSettings']);
        Route::put('/v1/developer/sms-settings', [App\Http\Controllers\Api\V1\DeveloperController::class, 'updateSmsSettings']);
        Route::post('/v1/developer/sms-test', [App\Http\Controllers\Api\V1\DeveloperController::class, 'testSms']);
    });

    // SMS notifications (paid feature)
    // Client SMS setup: also needs the developer's "Show SMS setup to users" switch.
    Route::get('/v1/sms/settings', [App\Http\Controllers\Api\V1\SmsController::class, 'settings'])
        ->middleware(['feature:sms', 'role.permission:sms-setup,can_read']);
    Route::put('/v1/sms/settings', [App\Http\Controllers\Api\V1\SmsController::class, 'updateSettings'])
        ->middleware(['feature:sms', 'role.permission:sms-setup,can_update']);
    Route::post('/v1/sms/test', [App\Http\Controllers\Api\V1\SmsController::class, 'test'])
        ->middleware(['feature:sms', 'role.permission:sms-setup,can_update']);
    Route::get('/v1/sms/logs', [App\Http\Controllers\Api\V1\SmsController::class, 'logs'])
        ->middleware(['feature:sms', 'role.permission:sms,can_read']);
    Route::get('/v1/sms/summary', [App\Http\Controllers\Api\V1\SmsController::class, 'summary'])
        ->middleware(['feature:sms', 'role.permission:sms,can_read']);
    Route::get('/v1/sms/customers', [App\Http\Controllers\Api\V1\SmsController::class, 'customers'])
        ->middleware(['feature:sms', 'role.permission:sms,can_create']);
    Route::post('/v1/sms/custom', [App\Http\Controllers\Api\V1\SmsController::class, 'sendCustom'])
        ->middleware(['feature:sms', 'role.permission:sms,can_create']);
    Route::post('/v1/sms/logs/{id}/resend', [App\Http\Controllers\Api\V1\SmsController::class, 'resend'])
        ->whereNumber('id')
        ->middleware(['feature:sms', 'role.permission:sms,can_create']);
    Route::delete('/v1/sms/logs/{id}', [App\Http\Controllers\Api\V1\SmsController::class, 'destroy'])
        ->whereNumber('id')
        ->middleware(['feature:sms', 'role.permission:sms,can_delete']);
    Route::post('/v1/sms/arrears/bulk',[App\Http\Controllers\Api\V1\SmsController::class, 'sendArrearsBulk'])
        ->middleware(['feature:sms', 'role.permission:sms,can_create']);
    Route::post('/v1/sms/arrears/{agreementId}', [App\Http\Controllers\Api\V1\SmsController::class, 'sendArrears'])
        ->whereNumber('agreementId')
        ->middleware(['feature:sms', 'role.permission:sms,can_create']);

    Route::get('/v1/payment-options', [App\Http\Controllers\Api\V1\PaymentOptionController::class, 'index']);

    // Permissions (Restricted to roles module access)
    Route::get('/v1/permissions', [App\Http\Controllers\Api\V1\PermissionController::class, 'index'])->middleware('super.admin');
    Route::put('/v1/permissions/{role}', [App\Http\Controllers\Api\V1\PermissionController::class, 'update'])->middleware('super.admin');
    Route::get('/v1/system/backups', [App\Http\Controllers\Api\V1\SystemBackupController::class, 'index'])->middleware('super.admin');
    Route::post('/v1/system/backups', [App\Http\Controllers\Api\V1\SystemBackupController::class, 'store'])->middleware('super.admin');
    Route::get('/v1/system/backups/{backup}/download', [App\Http\Controllers\Api\V1\SystemBackupController::class, 'download'])->middleware('super.admin');

    // Activity / audit log viewer: Super Admin only
    Route::get('/v1/activity-logs', [App\Http\Controllers\Api\V1\ActivityLogController::class, 'index'])->middleware('super.admin');
    Route::get('/v1/activity-logs/filters', [App\Http\Controllers\Api\V1\ActivityLogController::class, 'filters'])->middleware('super.admin');
    Route::get('/v1/activity-logs/{id}', [App\Http\Controllers\Api\V1\ActivityLogController::class, 'show'])->whereNumber('id')->middleware('super.admin');

    // Target setup: Super Admin only (dashboard charts read /v1/reports/targets)
    Route::get('/v1/targets', [App\Http\Controllers\Api\V1\TargetController::class, 'index'])->middleware('super.admin');
    Route::put('/v1/targets', [App\Http\Controllers\Api\V1\TargetController::class, 'update'])->middleware('super.admin');

    // Master Registries with dynamic RBAC checks
    Route::apiResource('/v1/companies', App\Http\Controllers\Api\V1\CompanyController::class)->middleware('role.permission:companies');
    Route::apiResource('/v1/branches', App\Http\Controllers\Api\V1\BranchController::class)->middleware('role.permission:branches');
    Route::apiResource('/v1/departments', App\Http\Controllers\Api\V1\DepartmentController::class)->middleware('role.permission:departments');
    Route::apiResource('/v1/stores', App\Http\Controllers\Api\V1\StoreController::class)->middleware('role.permission:stores');
    Route::apiResource('/v1/categories', App\Http\Controllers\Api\V1\CategoryController::class)->middleware('role.permission:categories');
    Route::apiResource('/v1/brands', App\Http\Controllers\Api\V1\BrandController::class)->middleware('role.permission:brands');
    Route::apiResource('/v1/makes', App\Http\Controllers\Api\V1\MakeController::class)->middleware('role.permission:makes');
    Route::apiResource('/v1/colors', App\Http\Controllers\Api\V1\ColorController::class)->middleware('role.permission:colors');
    Route::apiResource('/v1/items', App\Http\Controllers\Api\V1\ItemController::class)->middleware('role.permission:items');
    Route::post('/v1/customers/resolve-location-link', [App\Http\Controllers\Api\V1\CustomerController::class, 'resolveLocationLink'])
        ->middleware('role.permission:customers,can_read');
    // Before the resource, so "area-options" is not read as a customer id.
    Route::get('/v1/customers/area-options', [App\Http\Controllers\Api\V1\CustomerController::class, 'areaOptions'])->middleware('role.permission:customers');
    Route::apiResource('/v1/customers', App\Http\Controllers\Api\V1\CustomerController::class)->middleware('role.permission:customers');
    Route::apiResource('/v1/suppliers', App\Http\Controllers\Api\V1\SupplierController::class)->middleware('role.permission:suppliers');
    Route::apiResource('/v1/schemas', App\Http\Controllers\Api\V1\SchemaController::class)->middleware('role.permission:schemas');
    Route::apiResource('/v1/guarantors', App\Http\Controllers\Api\V1\GuarantorController::class)->middleware('role.permission:guarantors');
    Route::apiResource('/v1/banks', App\Http\Controllers\Api\V1\BankController::class)->middleware('role.permission:banks');
    Route::apiResource('/v1/bank-branches', App\Http\Controllers\Api\V1\BankBranchController::class)->middleware('role.permission:banks');
    Route::apiResource('/v1/areas', App\Http\Controllers\Api\V1\AreaController::class)->middleware('role.permission:areas');
    Route::apiResource('/v1/routes', App\Http\Controllers\Api\V1\RouteController::class)->middleware('role.permission:routes');
    Route::apiResource('/v1/salesmen', App\Http\Controllers\Api\V1\SalesmanController::class)->middleware('role.permission:salesmen');
    Route::apiResource('/v1/collectors', App\Http\Controllers\Api\V1\CollectorController::class)->middleware('role.permission:collectors');
    Route::post('/v1/collectors/{id}/offboard', [App\Http\Controllers\Api\V1\CollectorController::class, 'offboard'])
        ->whereNumber('id')->middleware('role.permission:collectors,can_update');
    Route::apiResource('/v1/seizers', App\Http\Controllers\Api\V1\SeizerController::class)->middleware('role.permission:seizers');
    Route::apiResource('/v1/roles', App\Http\Controllers\Api\V1\RoleController::class)->middleware('super.admin');
    Route::apiResource('/v1/users', App\Http\Controllers\Api\V1\UserController::class)->middleware('super.admin');
    Route::apiResource('/v1/sales-return-reasons', App\Http\Controllers\Api\V1\SalesReturnReasonController::class)->middleware('role.permission:sales-return-reasons');

    // ─── Inventory & Stock ────────────────────────────────────
    Route::get('/v1/stock', [App\Http\Controllers\Api\V1\StockController::class, 'index'])
        ->middleware('role.permission:items');
    Route::post('/v1/stock/receive', [App\Http\Controllers\Api\V1\StockController::class, 'receive'])
        ->middleware('role.permission:items');
    Route::post('/v1/stock/transfer', [App\Http\Controllers\Api\V1\StockController::class, 'transfer'])
        ->middleware('role.permission:items');
    Route::patch('/v1/stock/opening-serials/{transNo}', [App\Http\Controllers\Api\V1\StockController::class, 'updateOpeningSerials'])
        ->middleware('role.permission:items');
    Route::get('/v1/stock/reorder-alerts', [App\Http\Controllers\Api\V1\StockController::class, 'reorderAlerts'])
        ->middleware('role.permission:items');
    Route::get('/v1/stock/summary', [App\Http\Controllers\Api\V1\StockController::class, 'summary'])
        ->middleware('role.permission:items');
    Route::get('/v1/stock-adjustments', [App\Http\Controllers\Api\V1\StockAdjustmentController::class, 'index'])
        ->middleware('role.permission:stock-adjustments');
    Route::post('/v1/stock-adjustments', [App\Http\Controllers\Api\V1\StockAdjustmentController::class, 'store'])
        ->middleware('role.permission:stock-adjustments');
    // Stock sent between branches: send (create), receive / cancel / reject (update).
    Route::prefix('v1/branch-transfers')->group(function () {
        Route::get('/', [App\Http\Controllers\Api\V1\BranchTransferController::class, 'index'])
            ->middleware('role.permission:branch-transfers');
        Route::get('/options', [App\Http\Controllers\Api\V1\BranchTransferController::class, 'options'])
            ->middleware('role.permission:branch-transfers');
        Route::get('/{id}', [App\Http\Controllers\Api\V1\BranchTransferController::class, 'show'])
            ->whereNumber('id')
            ->middleware('role.permission:branch-transfers');
        Route::post('/', [App\Http\Controllers\Api\V1\BranchTransferController::class, 'store'])
            ->middleware('role.permission:branch-transfers,can_create');
        Route::post('/{id}/receive', [App\Http\Controllers\Api\V1\BranchTransferController::class, 'receive'])
            ->whereNumber('id')
            ->middleware('role.permission:branch-transfers,can_update');
        Route::post('/{id}/cancel', [App\Http\Controllers\Api\V1\BranchTransferController::class, 'cancel'])
            ->whereNumber('id')
            ->middleware('role.permission:branch-transfers,can_update');
        Route::post('/{id}/reject', [App\Http\Controllers\Api\V1\BranchTransferController::class, 'reject'])
            ->whereNumber('id')
            ->middleware('role.permission:branch-transfers,can_update');
    });
    // Where else an item is in stock, so staff can send the customer there or ask for a transfer.
    Route::get('/v1/stock/{itemCode}/branches', [App\Http\Controllers\Api\V1\StockController::class, 'otherBranches'])
        ->middleware('role.permission:items');
    Route::get('/v1/stock/{itemCode}', [App\Http\Controllers\Api\V1\StockController::class, 'stockLevel'])
        ->middleware('role.permission:items');
    Route::get('/v1/stock/{itemCode}/batches', [App\Http\Controllers\Api\V1\StockController::class, 'batches'])
        ->middleware('role.permission:items');
    Route::get('/v1/stock/{itemCode}/movements', [App\Http\Controllers\Api\V1\StockController::class, 'movements'])
        ->middleware('role.permission:items');

    // Price revisions (purchase price changes and reversals are Super Admin only, checked in the service)
    Route::get('/v1/price-revisions', [App\Http\Controllers\Api\V1\PriceRevisionController::class, 'index'])
        ->middleware('role.permission:price-revisions');
    Route::post('/v1/price-revisions/preview', [App\Http\Controllers\Api\V1\PriceRevisionController::class, 'preview'])
        ->middleware('role.permission:price-revisions,can_create');
    Route::post('/v1/price-revisions', [App\Http\Controllers\Api\V1\PriceRevisionController::class, 'store'])
        ->middleware('role.permission:price-revisions');
    Route::get('/v1/price-revisions/{id}', [App\Http\Controllers\Api\V1\PriceRevisionController::class, 'show'])
        ->whereNumber('id')
        ->middleware('role.permission:price-revisions');
    Route::post('/v1/price-revisions/{id}/reverse', [App\Http\Controllers\Api\V1\PriceRevisionController::class, 'reverse'])
        ->whereNumber('id')
        ->middleware('role.permission:price-revisions');

    // Purchases
    Route::get('/v1/purchase-orders/open', [App\Http\Controllers\Api\V1\PurchaseReceiptController::class, 'openOrders'])
        ->middleware('role.permission:purchases');
    Route::post('/v1/purchase-orders/{purchaseOrder}/approve', [App\Http\Controllers\Api\V1\PurchaseOrderController::class, 'approve'])
        ->middleware('role.permission:purchases');
    Route::post('/v1/purchase-orders/{purchaseOrder}/cancel', [App\Http\Controllers\Api\V1\PurchaseOrderController::class, 'cancel'])
        ->middleware('role.permission:purchases');
    Route::apiResource('/v1/purchase-orders', App\Http\Controllers\Api\V1\PurchaseOrderController::class)
        ->middleware('role.permission:purchases');

    Route::get('/v1/purchase-receipts', [App\Http\Controllers\Api\V1\PurchaseReceiptController::class, 'index'])
        ->middleware('role.permission:purchases');
    Route::post('/v1/purchase-receipts', [App\Http\Controllers\Api\V1\PurchaseReceiptController::class, 'store'])
        ->middleware('role.permission:purchases');
    Route::get('/v1/purchase-receipts/{purchaseReceipt}', [App\Http\Controllers\Api\V1\PurchaseReceiptController::class, 'show'])
        ->middleware('role.permission:purchases');
    Route::get('/v1/purchase-receipts/{purchaseReceipt}/print-data', [App\Http\Controllers\Api\V1\PurchaseReceiptController::class, 'printData'])
        ->middleware('role.permission:purchases');
    Route::patch('/v1/purchase-receipts/{purchaseReceipt}/serials', [App\Http\Controllers\Api\V1\PurchaseReceiptController::class, 'updateSerials'])
        ->middleware('role.permission:purchases');

    Route::get('/v1/items/{itemCode}/purchase-price-history', [App\Http\Controllers\Api\V1\PurchasePriceHistoryController::class, 'index'])
        ->where('itemCode', '[^/]+')
        ->middleware('role.permission:purchases');
    Route::get('/v1/items/{itemCode}/purchase-price-summary', [App\Http\Controllers\Api\V1\PurchasePriceHistoryController::class, 'summary'])
        ->where('itemCode', '[^/]+')
        ->middleware('role.permission:purchases');

    Route::get('/v1/purchase-returns', [App\Http\Controllers\Api\V1\PurchaseReturnController::class, 'index'])
        ->middleware(['feature:purchase_return', 'role.permission:purchases']);
    Route::post('/v1/purchase-returns', [App\Http\Controllers\Api\V1\PurchaseReturnController::class, 'store'])
        ->middleware(['feature:purchase_return', 'role.permission:purchases']);
    Route::get('/v1/purchase-returns/{purchaseReturn}', [App\Http\Controllers\Api\V1\PurchaseReturnController::class, 'show'])
        ->middleware(['feature:purchase_return', 'role.permission:purchases']);
    Route::get('/v1/purchase-returns/{purchaseReturn}/print-data', [App\Http\Controllers\Api\V1\PurchaseReturnController::class, 'printData'])
        ->middleware(['feature:purchase_return', 'role.permission:purchases']);

    Route::get('/v1/barcode-prints', [App\Http\Controllers\Api\V1\BarcodePrintController::class, 'index'])
        ->middleware('role.permission:purchases');
    Route::post('/v1/barcode-prints/mark', [App\Http\Controllers\Api\V1\BarcodePrintController::class, 'markPrinted'])
        ->middleware('role.permission:purchases');
    Route::post('/v1/barcode-prints/unmark', [App\Http\Controllers\Api\V1\BarcodePrintController::class, 'markUnprinted'])
        ->middleware('role.permission:purchases');

    // Invoice / receipt print log (drives the REPRINT badge)
    Route::get('/v1/document-prints/{type}/{key}', [App\Http\Controllers\Api\V1\DocumentPrintController::class, 'show'])
        ->where('key', '.*');
    Route::post('/v1/document-prints/{type}/{key}', [App\Http\Controllers\Api\V1\DocumentPrintController::class, 'store'])
        ->where('key', '.*');

    Route::get('/v1/supplier-payments/outstanding', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'outstanding'])
        ->middleware('role.permission:purchases');
    Route::get('/v1/supplier-payments', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'index'])
        ->middleware('role.permission:purchases');
    Route::get('/v1/supplier-payments/statement', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'statement'])
        ->middleware('role.permission:purchases');
    Route::post('/v1/supplier-payments', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'store'])
        ->middleware('role.permission:purchases,can_create');
    Route::get('/v1/supplier-payments/{supplierPayment}', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'show'])
        ->whereNumber('supplierPayment')
        ->middleware('role.permission:purchases');
    // Edit / cancel posted supplier payments ('supplier-payment-corrections' role permission).
    Route::get('/v1/supplier-payments/{supplierPayment}/correction-check', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'correctionCheck'])
        ->whereNumber('supplierPayment')
        ->middleware('role.permission:purchases');
    Route::put('/v1/supplier-payments/{supplierPayment}', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'update'])
        ->whereNumber('supplierPayment')
        ->middleware('role.permission:supplier-payment-corrections,can_update');
    Route::post('/v1/supplier-payments/{supplierPayment}/cancel', [App\Http\Controllers\Api\V1\SupplierPaymentController::class, 'cancel'])
        ->whereNumber('supplierPayment')
        ->middleware('role.permission:supplier-payment-corrections,can_delete');

    // Sales and customer accounts
    Route::get('/v1/sales-invoices', [App\Http\Controllers\Api\V1\SalesInvoiceController::class, 'index'])
        ->middleware('role.permission:sales');
    Route::post('/v1/sales-invoices', [App\Http\Controllers\Api\V1\SalesInvoiceController::class, 'store'])
        ->middleware('role.permission:sales');
    Route::get('/v1/sales-invoices/{salesInvoice}/print-data', [App\Http\Controllers\Api\V1\SalesInvoiceController::class, 'printData'])
        ->middleware('role.permission:sales');
    // Invoice edits: switched on per installation by the developer ('sales-invoice-edit' role permission).
    Route::middleware('feature:sales_invoice_edit')->group(function () {
        Route::get('/v1/sales-invoices/{salesInvoice}/edit-check', [App\Http\Controllers\Api\V1\SalesInvoiceController::class, 'editCheck'])
            ->whereNumber('salesInvoice')
            ->middleware('role.permission:sales-invoice-edit,can_update');
        Route::put('/v1/sales-invoices/{salesInvoice}', [App\Http\Controllers\Api\V1\SalesInvoiceController::class, 'update'])
            ->whereNumber('salesInvoice')
            ->middleware('role.permission:sales-invoice-edit,can_update');
    });
    Route::get('/v1/sales-invoices/{salesInvoice}', [App\Http\Controllers\Api\V1\SalesInvoiceController::class, 'show'])
        ->middleware('role.permission:sales');

    Route::get('/v1/customer-advances', [App\Http\Controllers\Api\V1\CustomerAdvanceController::class, 'index'])
        ->middleware('role.permission:sales');
    Route::post('/v1/customer-advances', [App\Http\Controllers\Api\V1\CustomerAdvanceController::class, 'store'])
        ->middleware('role.permission:sales');
    Route::get('/v1/customer-advances/{customerAdvance}', [App\Http\Controllers\Api\V1\CustomerAdvanceController::class, 'show'])
        ->middleware('role.permission:sales');

    // Opening Balances (go-live): every entry posts against 3001 Opening Balance Equity.
    Route::prefix('/v1/opening-balances')
        ->middleware('role.permission:opening-balances')
        ->controller(App\Http\Controllers\Api\V1\OpeningBalanceController::class)
        ->group(function () {
            Route::get('/summary', 'summary');
            Route::get('/customers', 'customers');
            Route::post('/customers', 'storeCustomer');
            Route::delete('/customers/{id}', 'destroyCustomer')->whereNumber('id');
            Route::get('/suppliers', 'suppliers');
            Route::post('/suppliers', 'storeSupplier');
            Route::delete('/suppliers/{id}', 'destroySupplier')->whereNumber('id');
            Route::get('/import-types', 'importTypes');
            Route::get('/import/{type}/template', 'importTemplate');
            Route::get('/seized', 'seized');
            Route::post('/seized', 'storeSeized');
            Route::delete('/seized/{id}', 'destroySeized')->whereNumber('id');
            Route::get('/banks', 'banks');
            Route::put('/banks/{id}', 'updateBank')->whereNumber('id');
            Route::get('/cheques', 'cheques');
            Route::post('/cheques', 'storeCheque');
            Route::delete('/cheques/{id}', 'destroyCheque')->whereNumber('id');
            Route::get('/advances', 'advances');
            Route::post('/advances', 'storeAdvance');
            Route::delete('/advances/{id}', 'destroyAdvance')->whereNumber('id');
        });

    // Bulk import review: the draft is a temporary file, so editing or discarding it only needs the right to import.
    Route::prefix('/v1/opening-balances/import/{type}/draft')
        ->middleware('role.permission:opening-balances,can_create')
        ->controller(App\Http\Controllers\Api\V1\OpeningBalanceController::class)
        ->group(function () {
            Route::post('/', 'uploadImportDraft');
            Route::get('/', 'showImportDraft');
            Route::put('/', 'updateImportDraft');
            Route::delete('/', 'discardImportDraft');
            Route::post('/publish', 'publishImportDraft');
        });
    Route::get('/v1/opening-balances/import/{type}/lookup/{column}', [App\Http\Controllers\Api\V1\OpeningBalanceController::class, 'importLookup'])
        ->middleware('role.permission:opening-balances,can_create');

    Route::get('/v1/customer-payments/outstanding', [App\Http\Controllers\Api\V1\CustomerPaymentController::class, 'outstanding'])
        ->middleware('role.permission:sales');
    Route::get('/v1/customer-payments/credit-customers', [App\Http\Controllers\Api\V1\CustomerPaymentController::class, 'creditCustomers'])
        ->middleware('role.permission:sales');
    Route::get('/v1/customer-payments', [App\Http\Controllers\Api\V1\CustomerPaymentController::class, 'index'])
        ->middleware('role.permission:sales');
    Route::post('/v1/customer-payments', [App\Http\Controllers\Api\V1\CustomerPaymentController::class, 'store'])
        ->middleware('role.permission:sales');
    Route::get('/v1/customer-payments/{customerPayment}', [App\Http\Controllers\Api\V1\CustomerPaymentController::class, 'show'])
        ->middleware('role.permission:sales');

    Route::get('/v1/sales-returns', [App\Http\Controllers\Api\V1\SalesReturnController::class, 'index'])
        ->middleware('role.permission:sales');
    Route::post('/v1/sales-returns', [App\Http\Controllers\Api\V1\SalesReturnController::class, 'store'])
        ->middleware('role.permission:sales');
    Route::get('/v1/sales-returns/{salesReturn}', [App\Http\Controllers\Api\V1\SalesReturnController::class, 'show'])
        ->middleware('role.permission:sales');

    // Cheque clearing
    Route::get('/v1/cheques/summary', [App\Http\Controllers\Api\V1\ChequeController::class, 'summary'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/cheques/customer', [App\Http\Controllers\Api\V1\ChequeController::class, 'customerIndex'])
        ->middleware('role.permission:accounts');
    Route::post('/v1/cheques/customer/{cheque}/pass', [App\Http\Controllers\Api\V1\ChequeController::class, 'passCustomer'])
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/cheques/customer/{cheque}/return', [App\Http\Controllers\Api\V1\ChequeController::class, 'returnCustomer'])
        ->middleware('role.permission:accounts,can_update');
    Route::get('/v1/cheques/supplier', [App\Http\Controllers\Api\V1\ChequeController::class, 'supplierIndex'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/cheques/supplier/{cheque}/print', [App\Http\Controllers\Api\V1\ChequeController::class, 'supplierPrint'])
        ->whereNumber('cheque')
        ->middleware('role.permission:accounts');
    Route::post('/v1/cheques/supplier/{cheque}/pass', [App\Http\Controllers\Api\V1\ChequeController::class, 'passSupplier'])
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/cheques/supplier/{cheque}/return', [App\Http\Controllers\Api\V1\ChequeController::class, 'returnSupplier'])
        ->middleware('role.permission:accounts,can_update');

    // Service tracking and repairs
    Route::get('/v1/service-tickets/options', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'options'])
        ->middleware('role.permission:service');
    Route::get('/v1/service-tickets/summary', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'summary'])
        ->middleware('role.permission:service');
    Route::get('/v1/service-tickets/warranty-check', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'warrantyCheck'])
        ->middleware('role.permission:service');
    Route::get('/v1/service-tickets/{serviceTicket}/print-data', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'printData'])
        ->whereNumber('serviceTicket')
        ->middleware('role.permission:service');
    Route::post('/v1/service-tickets/{serviceTicket}/handover', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'handover'])
        ->whereNumber('serviceTicket')
        ->middleware('role.permission:service,can_update');
    Route::post('/v1/service-tickets/{serviceTicket}/dispatch', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'dispatch'])
        ->middleware('role.permission:service,can_update');
    Route::post('/v1/service-tickets/{serviceTicket}/receive-back', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'receiveBack'])
        ->middleware('role.permission:service,can_update');
    Route::post('/v1/service-tickets/{serviceTicket}/assign-technician', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'assignTechnician'])
        ->middleware('role.permission:service,can_update');
    Route::post('/v1/service-tickets/{serviceTicket}/complete-repair', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'completeRepair'])
        ->middleware('role.permission:service,can_update');
    Route::post('/v1/service-tickets/{serviceTicket}/invoice', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'invoice'])
        ->middleware('role.permission:service,can_update');
    Route::post('/v1/service-tickets/{serviceTicket}/customer-payment', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'customerPayment'])
        ->middleware('role.permission:service,can_update');
    Route::post('/v1/service-tickets/{serviceTicket}/supplier-payment', [App\Http\Controllers\Api\V1\ServiceTicketController::class, 'supplierPayment'])
        ->middleware('role.permission:service,can_update');
    Route::apiResource('/v1/service-tickets', App\Http\Controllers\Api\V1\ServiceTicketController::class)
        ->middleware('role.permission:service');

    // Warranty: serial lookup and warranty claims
    Route::get('/v1/warranty/lookup/{serial}', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'lookup'])
        ->where('serial', '.*')
        ->middleware('role.permission:warranty-lookup');
    Route::get('/v1/warranty/invoice/{invoice}', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'lookupInvoice'])
        ->where('invoice', '.*')
        ->middleware('role.permission:warranty-lookup');
    Route::get('/v1/warranty-claims/lookup/{serial}', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'lookup'])
        ->where('serial', '.*')
        ->middleware('role.permission:warranty-claims');
    Route::get('/v1/warranty-claims/invoice/{invoice}', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'lookupInvoice'])
        ->where('invoice', '.*')
        ->middleware('role.permission:warranty-claims');
    Route::get('/v1/warranty-claims/summary', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'summary'])
        ->middleware('role.permission:warranty-claims');
    Route::post('/v1/warranty-claims/warranties/{warrantyId}/cancel', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'cancelWarranty'])
        ->whereNumber('warrantyId')
        ->middleware('role.permission:warranty-claims,can_update');
    Route::post('/v1/warranty-claims/warranties/{warrantyId}/restore', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'restoreWarranty'])
        ->whereNumber('warrantyId')
        ->middleware('role.permission:warranty-claims,can_update');
    Route::post('/v1/warranty-claims/{id}/status', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'changeStatus'])
        ->whereNumber('id')
        ->middleware('role.permission:warranty-claims,can_update');
    Route::post('/v1/warranty-claims/{id}/send-to-service', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'sendToService'])
        ->whereNumber('id')
        ->middleware('role.permission:warranty-claims,can_update');
    Route::get('/v1/warranty-claims/{id}/print-data', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'printData'])
        ->whereNumber('id')
        ->middleware('role.permission:warranty-claims');
    Route::get('/v1/warranty-claims/{id}/replacement-options', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'replacementOptions'])
        ->whereNumber('id')
        ->middleware('role.permission:warranty-claims,can_update');
    Route::get('/v1/warranty-claims', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'index'])
        ->middleware('role.permission:warranty-claims');
    Route::post('/v1/warranty-claims', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'store'])
        ->middleware('role.permission:warranty-claims');
    Route::get('/v1/warranty-claims/{id}', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'show'])
        ->whereNumber('id')
        ->middleware('role.permission:warranty-claims');
    Route::put('/v1/warranty-claims/{id}', [App\Http\Controllers\Api\V1\WarrantyClaimController::class, 'update'])
        ->whereNumber('id')
        ->middleware('role.permission:warranty-claims');

    // Financial operations
    Route::get('/v1/finance/options', [App\Http\Controllers\Api\V1\FinancialController::class, 'options'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/finance/summary', [App\Http\Controllers\Api\V1\FinancialController::class, 'summary'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/accounts', [App\Http\Controllers\Api\V1\FinancialController::class, 'accounts'])
        ->middleware('role.permission:accounts');
    Route::post('/v1/accounts', [App\Http\Controllers\Api\V1\FinancialController::class, 'storeAccount'])
        ->middleware('role.permission:accounts,can_create');
    Route::put('/v1/accounts/{id}', [App\Http\Controllers\Api\V1\FinancialController::class, 'updateAccount'])
        ->middleware('role.permission:accounts,can_update');
    Route::delete('/v1/accounts/{id}', [App\Http\Controllers\Api\V1\FinancialController::class, 'deleteAccount'])
        ->middleware('role.permission:accounts,can_delete');
    Route::get('/v1/vouchers', [App\Http\Controllers\Api\V1\FinancialController::class, 'vouchers'])
        ->middleware('role.permission:accounts');
    Route::post('/v1/vouchers', [App\Http\Controllers\Api\V1\FinancialController::class, 'storeVoucher'])
        ->middleware('role.permission:accounts,can_create');
    Route::post('/v1/vouchers/{id}/post', [App\Http\Controllers\Api\V1\FinancialController::class, 'postVoucher'])
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/vouchers/{id}/cancel', [App\Http\Controllers\Api\V1\FinancialController::class, 'cancelVoucher'])
        ->middleware('role.permission:accounts,can_update');
    Route::put('/v1/vouchers/{id}', [App\Http\Controllers\Api\V1\FinancialController::class, 'updateVoucher'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/vouchers/{id}/delete', [App\Http\Controllers\Api\V1\FinancialController::class, 'deleteVoucher'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_delete');
    // Journal entries (manual JVs), GL register and account ledger
    Route::get('/v1/journals', [App\Http\Controllers\Api\V1\JournalController::class, 'index'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/journals/register', [App\Http\Controllers\Api\V1\JournalController::class, 'register'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/journals/register/types', [App\Http\Controllers\Api\V1\JournalController::class, 'registerTypes'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/journals/{id}', [App\Http\Controllers\Api\V1\JournalController::class, 'show'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts');
    Route::post('/v1/journals', [App\Http\Controllers\Api\V1\JournalController::class, 'store'])
        ->middleware('role.permission:accounts,can_create');
    Route::put('/v1/journals/{id}', [App\Http\Controllers\Api\V1\JournalController::class, 'update'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/journals/{id}/post', [App\Http\Controllers\Api\V1\JournalController::class, 'post'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/journals/{id}/delete', [App\Http\Controllers\Api\V1\JournalController::class, 'destroy'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_delete');
    Route::get('/v1/accounts/{code}/ledger', [App\Http\Controllers\Api\V1\JournalController::class, 'accountLedger'])
        ->where('code', '[A-Za-z0-9._-]+')
        ->middleware('role.permission:accounts');
    Route::get('/v1/expenses', [App\Http\Controllers\Api\V1\FinancialController::class, 'expenses'])
        ->middleware('role.permission:accounts');
    Route::post('/v1/expenses', [App\Http\Controllers\Api\V1\FinancialController::class, 'storeExpense'])
        ->middleware('role.permission:accounts,can_create');
    Route::put('/v1/expenses/{id}', [App\Http\Controllers\Api\V1\FinancialController::class, 'updateExpense'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/expenses/{id}/delete', [App\Http\Controllers\Api\V1\FinancialController::class, 'deleteExpense'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_delete');
    // Banking: bank entries, bank book, account summary, reconciliation
    Route::get('/v1/bank-entries', [App\Http\Controllers\Api\V1\BankingController::class, 'entries'])
        ->middleware('role.permission:accounts');
    Route::post('/v1/bank-entries', [App\Http\Controllers\Api\V1\BankingController::class, 'storeEntry'])
        ->middleware('role.permission:accounts,can_create');
    Route::get('/v1/bank-entries/{id}', [App\Http\Controllers\Api\V1\BankingController::class, 'showEntry'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts');
    Route::put('/v1/bank-entries/{id}', [App\Http\Controllers\Api\V1\BankingController::class, 'updateEntry'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/bank-entries/{id}/void', [App\Http\Controllers\Api\V1\BankingController::class, 'voidEntry'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_delete');
    Route::get('/v1/bank-entries/{id}/history', [App\Http\Controllers\Api\V1\BankingController::class, 'entryHistory'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts');
    Route::get('/v1/banking/summary', [App\Http\Controllers\Api\V1\BankingController::class, 'summary'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/banking/book', [App\Http\Controllers\Api\V1\BankingController::class, 'book'])
        ->middleware('role.permission:accounts');
    Route::get('/v1/bank-reconciliations', [App\Http\Controllers\Api\V1\BankingController::class, 'reconciliations'])
        ->middleware('role.permission:accounts');
    Route::post('/v1/bank-reconciliations', [App\Http\Controllers\Api\V1\BankingController::class, 'startReconciliation'])
        ->middleware('role.permission:accounts,can_create');
    Route::get('/v1/bank-reconciliations/{id}', [App\Http\Controllers\Api\V1\BankingController::class, 'showReconciliation'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts');
    Route::put('/v1/bank-reconciliations/{id}', [App\Http\Controllers\Api\V1\BankingController::class, 'updateReconciliation'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/bank-reconciliations/{id}/items', [App\Http\Controllers\Api\V1\BankingController::class, 'reconciliationItems'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::post('/v1/bank-reconciliations/{id}/finalize', [App\Http\Controllers\Api\V1\BankingController::class, 'finalizeReconciliation'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    Route::delete('/v1/bank-reconciliations/{id}', [App\Http\Controllers\Api\V1\BankingController::class, 'discardReconciliation'])
        ->whereNumber('id')
        ->middleware('role.permission:accounts,can_update');
    // Monthly opening snapshot dashboard: Super Admin + roles granted 'monthly-snapshot'
    Route::get('/v1/monthly-snapshot', [App\Http\Controllers\Api\V1\MonthlySnapshotController::class, 'show'])
        ->middleware('role.permission:monthly-snapshot');
    Route::get('/v1/monthly-snapshot/periods', [App\Http\Controllers\Api\V1\MonthlySnapshotController::class, 'periods'])
        ->middleware('role.permission:monthly-snapshot');
    Route::post('/v1/monthly-snapshot/regenerate', [App\Http\Controllers\Api\V1\MonthlySnapshotController::class, 'regenerate'])
        ->middleware('super.admin');
    Route::get('/v1/reports/overview', [App\Http\Controllers\Api\V1\ReportingController::class, 'overview'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/targets', [App\Http\Controllers\Api\V1\ReportingController::class, 'targets'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/trial-balance', [App\Http\Controllers\Api\V1\ReportingController::class, 'trialBalance'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/balance-sheet', [App\Http\Controllers\Api\V1\ReportingController::class, 'balanceSheet'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/options', [App\Http\Controllers\Api\V1\ReportingController::class, 'options'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/day-ends', [App\Http\Controllers\Api\V1\ReportingController::class, 'dayEnds'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/stock-in-hand', [App\Http\Controllers\Api\V1\ReportingController::class, 'stockInHand'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/bin-card', [App\Http\Controllers\Api\V1\ReportingController::class, 'binCard'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/purchases', [App\Http\Controllers\Api\V1\ReportingController::class, 'purchases'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/sales', [App\Http\Controllers\Api\V1\ReportingController::class, 'sales'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/hire-purchase', [App\Http\Controllers\Api\V1\ReportingController::class, 'hirePurchase'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/cash-flow', [App\Http\Controllers\Api\V1\ReportingController::class, 'cashFlow'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/day-end-preview', [App\Http\Controllers\Api\V1\ReportingController::class, 'dayEndPreview'])
        ->middleware('role.permission:business-day-close');

    // Cashier sessions (shift open, close and handover). Closing someone else's session needs
    // can_update, which the service checks; the owner only needs read access.
    Route::get('/v1/cashier-sessions/current', [App\Http\Controllers\Api\V1\CashierSessionController::class, 'current'])
        ->middleware('role.permission:cashier-sessions,can_read');
    Route::post('/v1/cashier-sessions/open', [App\Http\Controllers\Api\V1\CashierSessionController::class, 'open'])
        ->middleware('role.permission:cashier-sessions,can_create');
    Route::post('/v1/cashier-sessions/{id}/close', [App\Http\Controllers\Api\V1\CashierSessionController::class, 'close'])
        ->whereNumber('id')
        ->middleware('role.permission:cashier-sessions,can_read');
    Route::get('/v1/cashier-sessions', [App\Http\Controllers\Api\V1\CashierSessionController::class, 'index'])
        ->middleware('role.permission:cashier-sessions,can_read');
    Route::get('/v1/cashier-sessions/{id}', [App\Http\Controllers\Api\V1\CashierSessionController::class, 'show'])
        ->whereNumber('id')
        ->middleware('role.permission:cashier-sessions,can_read');
    Route::get('/v1/hp-api/dashboard-overview', [App\Http\Controllers\Api\HpApi\DashboardChartsController::class, 'overview'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/day-end-summary', [App\Http\Controllers\Api\V1\ReportingController::class, 'dayEndSummary'])
        ->middleware('role.permission:business-day-close');
    Route::get('/v1/hp-api/dashboard-charts', [App\Http\Controllers\Api\HpApi\DashboardChartsController::class, 'index'])
        ->middleware('role.permission:reports');
    Route::get('/v1/hp-api/report-rows', [App\Http\Controllers\Api\HpApi\ReportRowsController::class, 'index'])
        ->middleware('role.permission:reports');
    Route::get('/v1/hp-api/transaction-detail', [App\Http\Controllers\Api\HpApi\ReportRowsController::class, 'detail'])
        ->middleware('role.permission:reports');
    Route::get('/v1/hp-api/recent-transactions', [App\Http\Controllers\Api\HpApi\ReportRowsController::class, 'recent'])
        ->middleware('role.permission:reports');
    Route::post('/v1/reports/day-end-close', [App\Http\Controllers\Api\V1\ReportingController::class, 'closeDay'])
        ->middleware('role.permission:business-day-close,can_create');
    Route::get('/v1/reports/custom', [App\Http\Controllers\Api\V1\CustomReportController::class, 'published'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/filter-options', [App\Http\Controllers\Api\V1\CustomReportController::class, 'filterOptions'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/custom/{slug}/run', [App\Http\Controllers\Api\V1\CustomReportController::class, 'run'])
        ->middleware('role.permission:reports');
    Route::get('/v1/reports/custom/{slug}/export', [App\Http\Controllers\Api\V1\CustomReportController::class, 'export'])
        ->middleware('role.permission:reports');

    // ─── Report Builder: developer account only ─────────────
    Route::post('/v1/report-builder/preview', [App\Http\Controllers\Api\V1\CustomReportController::class, 'preview'])
        ->middleware('developer');
    Route::post('/v1/report-builder/preview-export', [App\Http\Controllers\Api\V1\CustomReportController::class, 'previewExport'])
        ->middleware('developer');
    Route::get('/v1/report-builder/filter-options', [App\Http\Controllers\Api\V1\CustomReportController::class, 'filterOptions'])
        ->middleware('developer');
    Route::get('/v1/report-builder', [App\Http\Controllers\Api\V1\CustomReportController::class, 'index'])
        ->middleware('developer');
    Route::post('/v1/report-builder', [App\Http\Controllers\Api\V1\CustomReportController::class, 'store'])
        ->middleware('developer');
    Route::get('/v1/report-builder/{id}', [App\Http\Controllers\Api\V1\CustomReportController::class, 'show'])
        ->whereNumber('id')
        ->middleware('developer');
    Route::put('/v1/report-builder/{id}', [App\Http\Controllers\Api\V1\CustomReportController::class, 'update'])
        ->whereNumber('id')
        ->middleware('developer');
    Route::delete('/v1/report-builder/{id}', [App\Http\Controllers\Api\V1\CustomReportController::class, 'destroy'])
        ->whereNumber('id')
        ->middleware('developer');

    // ─── Hire Purchase ────────────────────────────────────────
    Route::post('/v1/hp/calculate', [App\Http\Controllers\Api\V1\HPController::class, 'calculate'])
        ->middleware('role.permission:hire-purchase');
    Route::get('/v1/hp/options', [App\Http\Controllers\Api\V1\HPController::class, 'options'])
        ->middleware('role.permission:hire-purchase');
    Route::get('/v1/hp/summary', [App\Http\Controllers\Api\V1\HPController::class, 'summary'])
        ->middleware('role.permission:hire-purchase');
    Route::get('/v1/hp/dashboard', [App\Http\Controllers\Api\V1\HPController::class, 'dashboard'])
        ->middleware('role.permission:hire-purchase');
    Route::get('/v1/hp/installments', [App\Http\Controllers\Api\V1\HPController::class, 'installments'])
        ->middleware('role.permission:installments');
    Route::get('/v1/hp/installments/agreements', [App\Http\Controllers\Api\V1\HPController::class, 'installmentAgreements'])
        ->middleware('role.permission:installments');
    // Printable installment receipts: switched on per installation by the developer.
    Route::middleware('feature:installment_receipts')->group(function () {
        Route::get('/v1/hp/installment-receipts/{receiptNo}', [App\Http\Controllers\Api\V1\HPController::class, 'installmentReceipt'])
            ->middleware('role.permission:installments');
    });

    // Receipt corrections: switched on per installation by the developer ('installment-corrections' role permission).
    Route::middleware('feature:installment_corrections')->group(function () {
        Route::get('/v1/hp/installment-receipts/{receiptNo}/correction-check', [App\Http\Controllers\Api\V1\HPController::class, 'installmentReceiptCorrectionCheck'])
            ->middleware('role.permission:installments,can_read');
        Route::post('/v1/hp/installment-receipts/{receiptNo}/cancel', [App\Http\Controllers\Api\V1\HPController::class, 'cancelInstallmentReceipt'])
            ->middleware('role.permission:installment-corrections,can_delete');
        Route::post('/v1/hp/installment-receipts/{receiptNo}/edit', [App\Http\Controllers\Api\V1\HPController::class, 'editInstallmentReceipt'])
            ->middleware('role.permission:installment-corrections,can_update');
    });
    Route::get('/v1/hp/installments/agreements/{id}',[App\Http\Controllers\Api\V1\HPController::class, 'installmentStatement'])
        ->whereNumber('id')
        ->middleware('role.permission:installments');
    Route::get('/v1/hp', [App\Http\Controllers\Api\V1\HPController::class, 'index'])
        ->middleware('role.permission:hire-purchase');
    Route::post('/v1/hp', [App\Http\Controllers\Api\V1\HPController::class, 'store'])
        ->middleware('role.permission:hire-purchase,can_create');
    Route::post('/v1/hp/opening', [App\Http\Controllers\Api\V1\HPController::class, 'storeOpening'])
        ->middleware('role.permission:hire-purchase,can_create');
    Route::post('/v1/hp/{id}/pay-at-once', [App\Http\Controllers\Api\V1\HPController::class, 'convert'])
        ->middleware('role.permission:hire-purchase,can_update');
    Route::post('/v1/hp/{id}/convert', [App\Http\Controllers\Api\V1\HPController::class, 'convert'])
        ->middleware('role.permission:hire-purchase,can_update');
    Route::post('/v1/hp/{id}/return', [App\Http\Controllers\Api\V1\HPController::class, 'returnAgreement'])
        ->middleware('role.permission:hire-purchase,can_update');
    Route::post('/v1/hp/{id}/down-payment', [App\Http\Controllers\Api\V1\HPController::class, 'collectDownPayment'])
        ->whereNumber('id')
        ->middleware('role.permission:hire-purchase,can_update');
    // Reschedule: the remaining balance becomes a new linked agreement ('hp-reschedule' role permission).
    Route::post('/v1/hp/{id}/reschedule/preview', [App\Http\Controllers\Api\V1\HPController::class, 'reschedulePreview'])
        ->whereNumber('id')
        ->middleware('role.permission:hp-reschedule,can_create');
    Route::post('/v1/hp/{id}/reschedule', [App\Http\Controllers\Api\V1\HPController::class, 'reschedule'])
        ->whereNumber('id')
        ->middleware('role.permission:hp-reschedule,can_create');
    // Agreement edits: switched on per installation by the developer ('hp-edit' role permission).
    Route::middleware('feature:hp_agreement_edit')->group(function () {
        Route::get('/v1/hp/{id}/edit-check', [App\Http\Controllers\Api\V1\HPController::class, 'editCheck'])
            ->whereNumber('id')
            ->middleware('role.permission:hp-edit,can_update');
        Route::put('/v1/hp/{id}', [App\Http\Controllers\Api\V1\HPController::class, 'update'])
            ->whereNumber('id')
            ->middleware('role.permission:hp-edit,can_update');
    });
    Route::get('/v1/hp/{id}', [App\Http\Controllers\Api\V1\HPController::class, 'show'])
        ->middleware('role.permission:hire-purchase');
    Route::get('/v1/hp/customers/{code}/last-collector', [App\Http\Controllers\Api\V1\HPController::class, 'lastCollectorForCustomer'])
        ->middleware('role.permission:hire-purchase');
    Route::patch('/v1/hp/{invoiceNo}/collector', [App\Http\Controllers\Api\V1\HPController::class, 'assignCollector'])
        ->middleware('role.permission:installments,can_update');

    // ─── HP Recovering App (field collection) ──────────────────
    // Auth reuses /v1/login, /v1/logout, /v1/user above — no separate login.
    Route::prefix('v1/recovery')->middleware('role.permission:hp-recovery')->group(function () {
        Route::get('/profile', [App\Http\Controllers\Api\V1\Recovery\RecoveryProfileController::class, 'show']);
        Route::get('/notifications', [App\Http\Controllers\Api\V1\Recovery\RecoveryNotificationController::class, 'index']);
        Route::get('/notifications/unread-count', [App\Http\Controllers\Api\V1\NotificationController::class, 'unreadCount']);
        Route::post('/notifications/read-all', [App\Http\Controllers\Api\V1\Recovery\RecoveryNotificationController::class, 'markAllRead']);
        Route::post('/notifications/{id}/read', [App\Http\Controllers\Api\V1\Recovery\RecoveryNotificationController::class, 'markRead'])->whereNumber('id');
        Route::post('/devices', [App\Http\Controllers\Api\V1\Recovery\RecoveryDeviceController::class, 'store']);
        Route::delete('/devices', [App\Http\Controllers\Api\V1\Recovery\RecoveryDeviceController::class, 'destroy']);
        Route::get('/dashboard', [App\Http\Controllers\Api\V1\Recovery\RecoveryDashboardController::class, 'index']);
        Route::get('/routes', [App\Http\Controllers\Api\V1\Recovery\RecoveryRouteController::class, 'index']);

        Route::get('/customers', [App\Http\Controllers\Api\V1\Recovery\RecoveryCustomerController::class, 'index']);
        Route::get('/exception-agreements', [App\Http\Controllers\Api\V1\Recovery\RecoveryCustomerController::class, 'exceptionAgreements']);
        Route::get('/customers/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryCustomerController::class, 'show'])->whereNumber('id');
        Route::get('/customers/{id}/agreements', [App\Http\Controllers\Api\V1\Recovery\RecoveryCustomerController::class, 'agreements'])->whereNumber('id');
        Route::put('/customers/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryCustomerController::class, 'update'])
            ->whereNumber('id')->middleware('role.permission:hp-recovery,can_update');

        Route::get('/agreements/{id}/statement', [App\Http\Controllers\Api\V1\Recovery\RecoveryAgreementController::class, 'statement'])->whereNumber('id');

        Route::get('/visits', [App\Http\Controllers\Api\V1\Recovery\RecoveryVisitController::class, 'index']);
        Route::get('/visits/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryVisitController::class, 'show'])->whereNumber('id');
        Route::post('/visits', [App\Http\Controllers\Api\V1\Recovery\RecoveryVisitController::class, 'store'])
            ->middleware('role.permission:hp-recovery,can_create');

        Route::get('/payments', [App\Http\Controllers\Api\V1\Recovery\RecoveryPaymentController::class, 'index']);
        Route::get('/payments/by-reference/{reference}', [App\Http\Controllers\Api\V1\Recovery\RecoveryPaymentController::class, 'showByReference']);
        Route::get('/payments/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryPaymentController::class, 'show'])->whereNumber('id');
        Route::post('/payments', [App\Http\Controllers\Api\V1\Recovery\RecoveryPaymentController::class, 'store'])
            ->middleware('role.permission:hp-recovery,can_create');

        Route::get('/day-end/today', [App\Http\Controllers\Api\V1\Recovery\RecoveryDayEndController::class, 'today']);
        Route::get('/day-end/banks', [App\Http\Controllers\Api\V1\Recovery\RecoveryDayEndController::class, 'banks']);
        Route::post('/day-end', [App\Http\Controllers\Api\V1\Recovery\RecoveryDayEndController::class, 'submit'])
            ->middleware('role.permission:hp-recovery,can_create');
    });

    // ─── HP Recovering App: admin approval queue ───────────────
    Route::prefix('v1/recovery/admin')->middleware('role.permission:hp-recovery')->group(function () {
        Route::post('/instructions', [App\Http\Controllers\Api\V1\Recovery\RecoveryNotificationController::class, 'sendInstruction'])
            ->middleware('role.permission:hp-recovery,can_update');
        Route::get('/submissions', [App\Http\Controllers\Api\V1\Recovery\RecoveryApprovalController::class, 'index']);
        Route::get('/submissions/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryApprovalController::class, 'show'])->whereNumber('id');
        Route::post('/submissions/{id}/approve', [App\Http\Controllers\Api\V1\Recovery\RecoveryApprovalController::class, 'approve'])
            ->whereNumber('id')->middleware('role.permission:hp-recovery,can_update');
        Route::post('/submissions/{id}/reject', [App\Http\Controllers\Api\V1\Recovery\RecoveryApprovalController::class, 'reject'])
            ->whereNumber('id')->middleware('role.permission:hp-recovery,can_update');
        Route::post('/submissions/{id}/reverse', [App\Http\Controllers\Api\V1\Recovery\RecoveryApprovalController::class, 'reverse'])
            ->whereNumber('id')->middleware('role.permission:hp-recovery,can_update');

        Route::get('/day-end', [App\Http\Controllers\Api\V1\Recovery\RecoveryDayEndController::class, 'index']);
        Route::get('/day-end/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryDayEndController::class, 'show'])->whereNumber('id');
        Route::post('/day-end/{id}/mark-received', [App\Http\Controllers\Api\V1\Recovery\RecoveryDayEndController::class, 'markReceived'])
            ->whereNumber('id')->middleware('role.permission:hp-recovery,can_update');
        Route::post('/day-end/{id}/mark-unreceived', [App\Http\Controllers\Api\V1\Recovery\RecoveryDayEndController::class, 'markUnreceived'])
            ->whereNumber('id')->middleware('role.permission:hp-recovery,can_update');

        Route::get('/collector-targets/list', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'list']);
        Route::get('/collector-targets', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'index']);
        Route::post('/collector-targets/calculate', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'calculate'])
            ->middleware('role.permission:hp-recovery,can_update');
        Route::post('/collector-targets/bulk-calculate', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'bulkCalculate'])
            ->middleware('role.permission:hp-recovery,can_create');
        Route::post('/collector-targets/resume-auto', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'resumeAuto'])
            ->middleware('role.permission:hp-recovery,can_update');
        Route::get('/collector-targets/breakdown', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'breakdown']);
        Route::put('/collector-targets', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'update'])
            ->middleware('role.permission:hp-recovery,can_update');
        Route::delete('/collector-targets', [App\Http\Controllers\Api\V1\Recovery\RecoveryCollectorTargetController::class, 'destroy'])
            ->middleware('role.permission:hp-recovery,can_delete');

        Route::get('/summary', [App\Http\Controllers\Api\V1\Recovery\RecoverySummaryController::class, 'index']);
    });

    // ─── HP Recovering App: date-based collector assignments ──
    Route::prefix('v1/recovery/admin/assignments')->middleware('role.permission:collector-assignments')->group(function () {
        Route::get('/', [App\Http\Controllers\Api\V1\Recovery\RecoveryAssignmentController::class, 'index']);
        Route::post('/', [App\Http\Controllers\Api\V1\Recovery\RecoveryAssignmentController::class, 'store'])
            ->middleware('role.permission:collector-assignments,can_create');
        Route::post('/check-conflict', [App\Http\Controllers\Api\V1\Recovery\RecoveryAssignmentController::class, 'checkConflict']);
        Route::get('/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryAssignmentController::class, 'show'])->whereNumber('id');
        Route::put('/{id}', [App\Http\Controllers\Api\V1\Recovery\RecoveryAssignmentController::class, 'update'])
            ->whereNumber('id')->middleware('role.permission:collector-assignments,can_update');
        Route::post('/{id}/replace', [App\Http\Controllers\Api\V1\Recovery\RecoveryAssignmentController::class, 'replace'])
            ->whereNumber('id')->middleware('role.permission:collector-assignments,can_create');
        Route::post('/{id}/cancel', [App\Http\Controllers\Api\V1\Recovery\RecoveryAssignmentController::class, 'cancel'])
            ->whereNumber('id')->middleware('role.permission:collector-assignments,can_update');
    });

    // ─── HP Seizures (seizing orders, collected goods) ────────
    Route::get('/v1/hp-seizures', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'index'])
        ->middleware('role.permission:hp-seizure');
    Route::post('/v1/hp-seizures', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'store'])
        ->middleware('role.permission:hp-seizure,can_create');
    Route::get('/v1/hp-seizures/{seizureNo}', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'show'])
        ->middleware('role.permission:hp-seizure');
    Route::get('/v1/hp-seizures/{seizureNo}/print', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'printData'])
        ->middleware('role.permission:hp-seizure');
    Route::post('/v1/hp-seizures/{seizureNo}/printed', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'markPrinted'])
        ->middleware('role.permission:hp-seizure');
    Route::post('/v1/hp-seizures/{seizureNo}/collect', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'collect'])
        ->middleware('role.permission:hp-seizure,can_update');
    Route::post('/v1/hp-seizures/{seizureNo}/cancel', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'cancel'])
        ->middleware('role.permission:hp-seizure,can_update');
    Route::patch('/v1/hp-seizures/{seizureNo}/details/{detail}/price', [App\Http\Controllers\Api\V1\HpSeizureController::class, 'updatePrice'])
        ->whereNumber('detail')
        ->middleware('role.permission:hp-seizure,can_update');

    // ─── Reminder Letters (arrears) ───────────────────────────
    Route::get('/v1/reminder-letters', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'index'])
        ->middleware('role.permission:reminder-letters');
    Route::get('/v1/reminder-letters/settings', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'settings'])
        ->middleware('role.permission:reminder-letters');
    Route::put('/v1/reminder-letters/settings', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'updateSettings'])
        ->middleware('role.permission:reminder-letters,can_update');
    Route::get('/v1/reminder-letters/templates', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'templates'])
        ->middleware('role.permission:reminder-letters');
    Route::put('/v1/reminder-letters/templates/{stage}', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'updateTemplate'])
        ->whereNumber('stage')
        ->middleware('role.permission:reminder-letters,can_update');
    Route::post('/v1/reminder-letters/render', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'render'])
        ->middleware('role.permission:reminder-letters,can_read');
    Route::post('/v1/reminder-letters/mark-printed', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'markPrinted'])
        ->middleware('role.permission:reminder-letters,can_create');
    Route::put('/v1/reminder-letters/next-date', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'updateNextDate'])
        ->middleware('role.permission:reminder-letters,can_update');
    Route::delete('/v1/reminder-letters/next-date', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'clearNextDate'])
        ->middleware('role.permission:reminder-letters,can_update');
    Route::get('/v1/reminder-letters/history', [App\Http\Controllers\Api\V1\ReminderLetterController::class, 'history'])
        ->middleware('role.permission:reminder-letters');

    // ─── Installments ─────────────────────────────────────────
    Route::get('/v1/installments/{id}', [App\Http\Controllers\Api\V1\HPController::class, 'getInstallment'])
        ->middleware('role.permission:installments');
    Route::post('/v1/installments/{id}/pay', [App\Http\Controllers\Api\V1\HPController::class, 'payInstallment'])
        ->middleware('role.permission:installments,can_create');
});
