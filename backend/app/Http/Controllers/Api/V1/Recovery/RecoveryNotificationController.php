<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\AppNotification;
use App\Models\User;
use App\Services\Notifications\RecoveryNotifier;
use Illuminate\Http\Request;

class RecoveryNotificationController extends BaseController
{
    public function index(Request $request)
    {
        $request->validate(['page' => ['sometimes', 'integer', 'min:1']]);
        $query = AppNotification::where('user_id', $request->user()->id);
        $page = (clone $query)->latest('created_at')->latest('id')->simplePaginate(20);
        return $this->successResponse([
            'items' => $page->getCollection()->map(fn (AppNotification $item) => [
                'id' => $item->id,
                'type' => $item->data['type'] ?? 'general',
                'title' => $item->title,
                'body' => $item->body,
                'data' => array_intersect_key($item->data ?? [], ['collectionId' => true]),
                'createdAt' => $item->created_at,
                'readAt' => $item->read_at,
            ]),
            'nextPage' => $page->hasMorePages() ? $page->currentPage() + 1 : null,
            'unreadCount' => $query->whereNull('read_at')->count(),
        ]);
    }

    public function markRead(Request $request, int $id)
    {
        $item = AppNotification::where('user_id', $request->user()->id)->findOrFail($id);
        AppNotification::whereKey($item->id)->whereNull('read_at')->update(['read_at' => now()]);
        return $this->successResponse(null);
    }

    public function markAllRead(Request $request)
    {
        AppNotification::where('user_id', $request->user()->id)->whereNull('read_at')->update(['read_at' => now()]);
        return $this->successResponse(null);
    }

    public function sendInstruction(Request $request, RecoveryNotifier $notifier)
    {
        $data = $request->validate([
            'user_id' => ['required', 'integer'],
            'title' => ['required', 'string', 'max:100'],
            'body' => ['required', 'string', 'max:1000'],
        ]);
        $employee = User::where('BC', $request->user()->BC)->whereNotNull('collector_id')->findOrFail($data['user_id']);
        $notifier->instruction($employee, $data['title'], $data['body']);

        return $this->successResponse(null, 'Instruction sent.', 201);
    }
}
