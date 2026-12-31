'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowRight,
  Bell,
  BellRing,
  Bot,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Flame,
  HelpCircle,
  LifeBuoy,
  LoaderCircle,
  Maximize2,
  Megaphone,
  MessageSquare,
  Minimize2,
  Minus,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { RobotControl, RobotMascotProps } from '@/components/robot-3d/RobotMascot';

// Dynamically import the 3D robot mascot without SSR to ensure WebGL only initializes on client
const RobotMascot = dynamic<RobotMascotProps>(() => import('@/components/robot-3d/RobotMascot'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center">
      <div className="h-14 w-14 animate-pulse rounded-full bg-emerald-500/20 border border-emerald-400/40" />
    </div>
  ),
});

interface HelpDeskRequest {
  id: number;
  title: string;
  task_type: string;
  priority: string;
  description: string | null;
  requester_name: string;
  status: 'Pending' | 'Accepted' | 'Rejected';
  progress: string;
  rejection_reason: string | null;
  task_number: number | null;
  attachments_count: number;
  created_at: string;
  reviewed_at: string | null;
  completed_at: string | null;
}

interface HelpDeskMeta {
  task_types: string[];
  priorities: string[];
}

interface Announcement {
  id: number;
  title: string;
  message: string;
  created_at: string;
  is_read: boolean;
}

type HelpDeskFaq = (typeof FAQ_KNOWLEDGE_BASE)[number];

/** Each rich message type carries its own data shape. */
type ChatPayload =
  | { type?: 'text' | 'ticket_detail'; data?: undefined }
  | { type: 'ticket_success'; data: HelpDeskRequest | undefined }
  | { type: 'tickets_list'; data: HelpDeskRequest[] }
  | { type: 'faqs'; data: HelpDeskFaq };

type ChatMessage = {
  id: string;
  sender: 'bot' | 'user';
  text: string;
  time: string;
  /** Quick-reply chips shown under the latest bot message */
  options?: string[];
} & ChatPayload;

/** addBotMessage(text, type?, data?, options?) with data matching the type. */
type BotMessageArgs =
  | [type?: 'text' | 'ticket_detail', data?: undefined, options?: string[]]
  | [type: 'ticket_success', data: HelpDeskRequest | undefined, options?: string[]]
  | [type: 'tickets_list', data: HelpDeskRequest[], options?: string[]]
  | [type: 'faqs', data: HelpDeskFaq, options?: string[]];

const chatTime = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Steps of the conversational ticket flow (null = normal chat) */
type TicketStep = 'title' | 'description' | 'type' | 'priority' | 'phone' | 'files' | 'confirm';

const EMPTY_TICKET = {
  title: '',
  task_type: 'Error',
  priority: 'Normal',
  description: '',
  requester_phone: '',
};

const SKIP_WORDS = ['skip', 'no', 'nope', 'none', 'no thanks', 'done', "that's all", 'no, that’s all', 'no, send it'];

const DEFAULT_META: HelpDeskMeta = {
  task_types: ['Error', 'Modification', 'New', 'Installation', 'Maintenance'],
  priorities: ['Normal', 'Urgent', 'Fire'],
};

const TYPE_COLORS: Record<string, string> = {
  Error: 'bg-rose-50 text-rose-700 border-rose-200',
  Modification: 'bg-amber-50 text-amber-700 border-amber-200',
  New: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Installation: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Maintenance: 'bg-purple-50 text-purple-700 border-purple-200',
};

const FAQ_KNOWLEDGE_BASE = [
  {
    keywords: ['hire purchase', 'hp contract', 'agreement', 'create contract', 'new hp'],
    title: 'How to create a Hire Purchase (HP) Agreement?',
    summary: 'Navigate to HP Contracts to issue a new hire purchase sale with payment terms.',
    steps: [
      'Go to Master Data > Customers and ensure the customer is registered with verified NIC and Guarantor.',
      'Go to Operations > HP Contracts and click "+ New Agreement".',
      'Select the Customer, add items with their serial numbers, and choose the Payment Schema (terms & interest).',
      'Review down payment, monthly installments, and click "Submit Agreement".',
      'Print the official agreement statement and issue the customer receipt.',
    ],
    link: '/dashboard/schemas',
    linkText: 'View Schemas & Terms',
  },
  {
    keywords: ['due', 'payment', 'installment', 'collect', 'receipt', 'due collection'],
    title: 'How to collect Due Payments & Installments?',
    summary: 'Record monthly installments and print automated payment receipts with penalty calculations.',
    steps: [
      'Go to Operations > Due Collection or search the customer contract.',
      'Enter the collection amount, payment method (Cash, Bank Transfer, or Cheque).',
      'The system automatically recalculates outstanding principal, accrued interest, and penalty fee if late.',
      'Click "Save & Print Receipt" to provide the customer with a signed receipt.',
    ],
    link: '/dashboard/hp-contracts',
    linkText: 'Go to HP Contracts',
  },
  {
    keywords: ['customer', 'nic', 'guarantor', 'add customer', 'register'],
    title: 'How to register a Customer & Guarantor?',
    summary: 'Add a new customer with national ID validation and link reliable guarantors.',
    steps: [
      'Open Master Data > Customers.',
      'Click "+ New Customer", fill in full name, NIC/BR number, mobile phone, and residential address.',
      'Attach a guarantor from Master Data > Guarantors for HP agreement eligibility.',
      'Save customer profile to start issuing contracts.',
    ],
    link: '/dashboard/customers',
    linkText: 'Open Customers',
  },
  {
    keywords: ['item', 'stock', 'barcode', 'serial', 'inventory'],
    title: 'How to register Stock Items & Barcodes?',
    summary: 'Manage inventory items, barcodes, warranty duration, and serial number tracking.',
    steps: [
      'Open Master Data > Items.',
      'Click "+ Add Item" and specify Model, Brand, Category, Cost Price, and Cash/HP Selling Price.',
      'For serialized goods, input or scan serial numbers upon receiving goods from Suppliers.',
      'Use the Barcode tool to generate and print labels for warehouse inventory.',
    ],
    link: '/dashboard/items',
    linkText: 'Open Items Catalog',
  },
  {
    keywords: ['report', 'due report', 'hp due', 'ledger', 'statement'],
    title: 'How to generate HP Due Reports & Statements?',
    summary: 'Export collection sheets, overdue lists, and branch summaries in PDF or Excel.',
    steps: [
      'Navigate to Reports in the navigation menu.',
      'Select "HP Due Report" to view all accounts with overdue payments grouped by seizer or branch.',
      'Set filter criteria: Due Date Range, Branch Code, or Status.',
      'Click "Export PDF" or "Export Excel" for field seizers.',
    ],
    link: '/dashboard/reports',
    linkText: 'Open Reports',
  },
  {
    keywords: ['sms', 'gateway', 'reminder', 'notification'],
    title: 'How to send automated SMS Payment Reminders?',
    summary: 'Configure SMS gateway templates to send automated reminders before and after due dates.',
    steps: [
      'Go to System > SMS Gateway in the navigation menu.',
      'Verify SMS account balance and gateway credentials.',
      'Customize message templates for installment due notifications and payment receipts.',
      'Trigger bulk reminder notifications to customers with pending balances.',
    ],
    link: '/dashboard/sms',
    linkText: 'Configure SMS Gateway',
  },
];

const CHAT_DEFAULT_SIZE = { width: 410, height: 620 };
const CHAT_EXPANDED_SIZE = { width: 720, height: 860 };
const CHAT_MIN_SIZE = { width: 360, height: 460 };

/** Keep the chat window between its minimum size and the viewport (minus the robot/margins). */
function clampChatSize(width: number, height: number) {
  const maxWidth = Math.max(CHAT_MIN_SIZE.width, window.innerWidth - 40);
  const maxHeight = Math.max(CHAT_MIN_SIZE.height, window.innerHeight - 112);
  return {
    width: Math.round(Math.min(maxWidth, Math.max(CHAT_MIN_SIZE.width, width))),
    height: Math.round(Math.min(maxHeight, Math.max(CHAT_MIN_SIZE.height, height))),
  };
}

// ---- DEV ONLY: dummy announcements to preview the Beebo notice ----
// Open any page with ?beebo-demo in the URL (only in development builds).
const DEMO_ANNOUNCEMENTS: Omit<Announcement, 'created_at'>[] = [
  {
    id: 9001,
    title: 'System maintenance this Sunday, 10 PM – 12 AM',
    message:
      'HP-Kreethya will be offline for about 2 hours for a database upgrade.\n\nPlease finish due collections and print receipts before 10 PM. Unsaved work may be lost.',
    is_read: false,
  },
  {
    id: 9002,
    title: 'New: Bulk SMS reminders for overdue customers',
    message:
      'You can now send payment reminders to every overdue customer in one click from System > SMS Gateway.\n\nTemplates support the customer name, due amount and due date.',
    is_read: false,
  },
  {
    id: 9003,
    title: 'Interest rates updated in Payment Schemas',
    message: 'The 12- and 24-month schemas now use the new interest rates from 1 December. Existing contracts are not affected.',
    is_read: true,
  },
];
// Arrives a few seconds after the page loads, so you can watch Beebo react.
const DEMO_LATE_ANNOUNCEMENT: Omit<Announcement, 'created_at'> = {
  id: 9004,
  title: '🎉 Year-end stock count starts on 28 December',
  message: 'Each branch must complete the stock count by 31 December. Use Items > Stock Count to scan serial numbers.',
  is_read: false,
};

function isBeeboDemo() {
  return (
    process.env.NODE_ENV !== 'production' &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).has('beebo-demo')
  );
}

function demoItem(item: Omit<Announcement, 'created_at'>, minutesAgo: number): Announcement {
  return { ...item, created_at: new Date(Date.now() - minutesAgo * 60000).toISOString() };
}

/** `startMinimized`: only the robot's head shows at first, on pages with buttons in its corner. */
export function HelpDeskRobotCompanion({ startMinimized = false }: { startMinimized?: boolean }) {
  const { user } = useAuth();
  return <RobotCompanion key={user?.id ?? 'guest'} startMinimized={startMinimized} />;
}

function RobotCompanion({ startMinimized }: { startMinimized: boolean }) {
  const pathname = usePathname();
  const { user, hasPermission } = useAuth();
  const canRead = hasPermission('help-desk', 'can_read');
  const canCreate = hasPermission('help-desk', 'can_create');

  // Chat window state
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(startMinimized);
  const [minimizedByPage, setMinimizedByPage] = useState(startMinimized);
  if (minimizedByPage !== startMinimized) {
    // Entering or leaving such a page.
    setMinimizedByPage(startMinimized);
    setIsMinimized(startMinimized);
  }
  const [activeTab, setActiveTab] = useState<'chat' | 'tickets' | 'faqs' | 'updates'>('chat');
  const [updates, setUpdates] = useState<Announcement[] | null>(null);
  const [updatesError, setUpdatesError] = useState('');
  const [readError, setReadError] = useState<number | null>(null);
  const [expandedUpdate, setExpandedUpdate] = useState<number | null>(null);
  const [refreshUpdates, setRefreshUpdates] = useState(0);
  const confirmedReads = useRef(new Set<number>());
  const [demo] = useState(isBeeboDemo);
  const canSeeUpdates = canRead || demo;
  const unread = canSeeUpdates ? updates?.filter(item => !item.is_read).length ?? 0 : 0;

  // DEV ONLY demo: load dummy updates, then a new one "arrives" after 8 seconds.
  useEffect(() => {
    if (!demo) return;
    const first = window.setTimeout(() => {
      setUpdates([demoItem(DEMO_ANNOUNCEMENTS[0], 5), demoItem(DEMO_ANNOUNCEMENTS[1], 90), demoItem(DEMO_ANNOUNCEMENTS[2], 60 * 24 * 3)]);
    }, 1500);
    const late = window.setTimeout(() => {
      setUpdates(items => [demoItem(DEMO_LATE_ANNOUNCEMENT, 0), ...(items ?? [])]);
    }, 9500);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(late);
    };
  }, [demo, refreshUpdates]);

  useEffect(() => {
    if (demo || !user?.id || !canRead) return;
    let active = true;
    let loading = false;
    async function refresh() {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const { data } = await api.get<Announcement[]>('/v1/help-desk/announcements');
        if (active) {
          setUpdates((data ?? []).map(item => ({ ...item, is_read: item.is_read || confirmedReads.current.has(item.id) })));
          setUpdatesError('');
        }
      } catch (err) {
        if (active) setUpdatesError(getApiErrorMessage(err));
      } finally {
        loading = false;
      }
    }
    void refresh();
    const interval = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [demo, user?.id, canRead, refreshUpdates]);

  async function markUpdateRead(id: number) {
    try {
      if (demo) await new Promise(resolve => setTimeout(resolve, 300));
      else await api.post(`/v1/help-desk/announcements/${id}/read`, {});
      confirmedReads.current.add(id);
      setUpdates(items => items?.map(item => item.id === id ? { ...item, is_read: true } : item) ?? null);
      setReadError(current => current === id ? null : current);
    } catch {
      setReadError(id);
    }
  }

  const [markingAll, setMarkingAll] = useState(false);
  async function markAllRead() {
    const ids = updates?.filter(item => !item.is_read).map(item => item.id) ?? [];
    if (!ids.length) return;
    setMarkingAll(true);
    await Promise.all(ids.map(id => markUpdateRead(id)));
    setMarkingAll(false);
  }

  // ---- Announcement notice: Beebo pops a speech bubble and reacts when a new update arrives ----
  const robotControl = useRef<RobotControl | null>({});
  const latestUnread = canSeeUpdates
    ? updates?.filter(item => !item.is_read).reduce<Announcement | null>(
        (latest, item) => (!latest || new Date(item.created_at) > new Date(latest.created_at) ? item : latest),
        null
      ) ?? null
    : null;
  // "Later" hides the bubble for that update until a newer one arrives (kept for this browser session).
  const [dismissedNotice, setDismissedNotice] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    const saved = Number(window.sessionStorage.getItem('beebo-dismissed-update'));
    return Number.isFinite(saved) && saved > 0 ? saved : null;
  });
  const showNotice = !!latestUnread && dismissedNotice !== latestUnread.id && !isOpen;

  const dismissNotice = () => {
    if (!latestUnread) return;
    setDismissedNotice(latestUnread.id);
    window.sessionStorage.setItem('beebo-dismissed-update', String(latestUnread.id));
  };

  const openUpdate = (id?: number) => {
    setIsMinimized(false);
    setActiveTab('updates');
    setIsOpen(true);
    if (id != null) {
      setExpandedUpdate(id);
      const item = updates?.find(u => u.id === id);
      if (item && !item.is_read) void markUpdateRead(id);
    }
  };

  // Robot reaction: hands up + happy jump when a new update shows up.
  const latestUnreadId = latestUnread?.id ?? null;
  const lastAnnouncedId = useRef<number | null>(null);
  useEffect(() => {
    const ctl = robotControl.current;
    if (latestUnreadId == null || !ctl || latestUnreadId === lastAnnouncedId.current) return;
    lastAnnouncedId.current = latestUnreadId;
    ctl.pose = 'hi';
    ctl.jumpReq = true;
    const timer = window.setTimeout(() => { ctl.pose = 'idle'; }, 2600);
    return () => {
      window.clearTimeout(timer);
      ctl.pose = 'idle';
    };
  }, [latestUnreadId]);

  // Gentle reminder: while updates are unread and the chat is closed, Beebo hops now and then.
  useEffect(() => {
    if (!unread || isOpen) return;
    const interval = window.setInterval(() => {
      const ctl = robotControl.current;
      if (!ctl || document.hidden) return;
      ctl.jumpReq = true;
    }, 25000);
    return () => window.clearInterval(interval);
  }, [unread, isOpen]);

  // Chat window size: opens compact; the user can drag the top-left corner or use
  // the expand button to make it larger. The window is anchored bottom-right.
  const [chatSize, setChatSize] = useState(CHAT_DEFAULT_SIZE);
  const isExpanded = chatSize.width > CHAT_DEFAULT_SIZE.width || chatSize.height > CHAT_DEFAULT_SIZE.height;

  const startChatResize = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const start = chatSize;
      const onMove = (move: PointerEvent) => setChatSize(clampChatSize(start.width + startX - move.clientX, start.height + startY - move.clientY));
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.body.style.userSelect = '';
      };
      document.body.style.userSelect = 'none';
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [chatSize]
  );

  const toggleChatExpanded = () =>
    setChatSize(isExpanded ? CHAT_DEFAULT_SIZE : clampChatSize(CHAT_EXPANDED_SIZE.width, CHAT_EXPANDED_SIZE.height));

  // Helpdesk Data state
  const [requests, setRequests] = useState<HelpDeskRequest[]>([]);
  const [meta, setMeta] = useState<HelpDeskMeta>(DEFAULT_META);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [helpdeskConfigured, setHelpdeskConfigured] = useState<boolean | null>(null);

  // Chat conversation state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isBotTyping, setIsBotTyping] = useState(false);

  // Conversational ticket flow: Beebo asks one question at a time
  const [ticketStep, setTicketStep] = useState<TicketStep | null>(null);
  const [ticketForm, setTicketForm] = useState(EMPTY_TICKET);
  const [ticketFiles, setTicketFiles] = useState<File[]>([]);
  const [submittingTicket, setSubmittingTicket] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll messages
  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isBotTyping, isOpen, scrollToBottom]);

  // Load helpdesk requests & meta
  const loadHelpdeskData = useCallback(async () => {
    if (!canRead) return;
    setLoadingRequests(true);
    try {
      const [reqRes, metaRes] = await Promise.allSettled([
        api.get<HelpDeskRequest[]>('/v1/help-desk/requests'),
        api.get<HelpDeskMeta>('/v1/help-desk/meta'),
      ]);

      if (reqRes.status === 'fulfilled' && reqRes.value.success) {
        setRequests(reqRes.value.data || []);
        setHelpdeskConfigured(true);
      } else {
        // If 503 or error, it might not be configured
        setHelpdeskConfigured(false);
      }

      if (metaRes.status === 'fulfilled' && metaRes.value.success && metaRes.value.data) {
        setMeta(metaRes.value.data);
      }
    } catch {
      setHelpdeskConfigured(false);
    } finally {
      setLoadingRequests(false);
    }
  }, [canRead]);

  // Defer the help-desk API calls until the chat is first opened (it is mounted on every page).
  const helpdeskLoadedRef = useRef(false);
  useEffect(() => {
    if (canRead && isOpen && !helpdeskLoadedRef.current) {
      helpdeskLoadedRef.current = true;
      loadHelpdeskData();
    }
  }, [canRead, isOpen, loadHelpdeskData]);

  // Welcome greeting is always the first message; derived from the user instead of stored,
  // so it picks up the name once the user has loaded.
  const welcomeName = user?.username ? user.username.toUpperCase() : 'USER';
  const [welcomeTime] = useState(chatTime);
  const chatMessages: ChatMessage[] = [
    {
      id: 'msg-welcome',
      sender: 'bot',
      text: `Hi ${welcomeName}! 👋 I'm Beebo. What can I help you with today?`,
      time: welcomeTime,
      type: 'text',
      options: ['Report an issue', 'Check my tickets'],
    },
    ...messages,
  ];

  // Toggle chatbot
  const toggleChat = () => {
    setIsOpen((prev) => !prev);
  };

  // Bot response helper
  const addBotMessage = (text: string, ...[type = 'text', data, options]: BotMessageArgs) => {
    setIsBotTyping(true);
    setTimeout(() => {
      setIsBotTyping(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-${Date.now()}-${Math.random()}`,
          sender: 'bot',
          text,
          time: chatTime(),
          options,
          // BotMessageArgs already ties `data` to `type` at every call site.
          ...({ type, data } as ChatPayload),
        },
      ]);
    }, 600);
  };

  const addUserMessage = (text: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}-${Math.random()}`,
        sender: 'user',
        text,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        type: 'text',
      },
    ]);
  };

  const resetTicket = () => {
    setTicketStep(null);
    setTicketForm(EMPTY_TICKET);
    setTicketFiles([]);
  };

  const askConfirm = (form: typeof EMPTY_TICKET, files: File[]) => {
    setTicketStep('confirm');
    const lines = [
      `Here's what I'll send to the support team:`,
      ``,
      `• ${form.title}`,
      `• ${form.task_type} · ${form.priority === 'Fire' ? '🔥 Fire' : form.priority} priority`,
      `• "${form.description}"`,
      form.requester_phone ? `• Call back on ${form.requester_phone}` : null,
      files.length ? `• ${files.length} file${files.length > 1 ? 's' : ''} attached` : null,
      ``,
      `Shall I send it?`,
    ].filter((l) => l !== null);
    addBotMessage(lines.join('\n'), 'text', undefined, ['Yes, send it', 'Cancel']);
  };

  const startTicketChat = (firstText?: string) => {
    if (!canCreate) {
      addBotMessage("Your account doesn't have permission to create support tickets. Please contact your system provider.");
      return;
    }
    const lower = (firstText || '').toLowerCase();
    const isFire = lower.includes('fire') || lower.includes('critical');
    const isUrgent = isFire || lower.includes('urgent');
    // If the user already described the problem, use it as the title
    const genericStart = /^(create|submit|new|raise|open|report)\b.*\b(ticket|request|issue|bug|error)\b\s*$/i.test(firstText || '');
    const title = firstText && firstText.length > 8 && !genericStart ? firstText : '';

    setTicketFiles([]);
    setTicketForm({ ...EMPTY_TICKET, title, priority: isFire ? 'Fire' : isUrgent ? 'Urgent' : 'Normal' });

    if (title) {
      setTicketStep('description');
      addBotMessage(
        isFire
          ? `🚨 Sounds serious — I'll flag it as urgent. Can you tell me a bit more about what happened?`
          : `Sorry to hear that. Can you tell me a bit more about what happened, and what you were doing at the time?`
      );
    } else {
      setTicketStep('title');
      addBotMessage(`Sure, I can raise a ticket for you. 🙂 What's the problem, in a few words?`);
    }
  };

  // Handle a reply while Beebo is collecting ticket details
  const handleTicketReply = (text: string) => {
    const lower = text.toLowerCase().trim();

    if (['cancel', 'stop', 'never mind', 'nevermind', 'quit'].includes(lower)) {
      resetTicket();
      addBotMessage(`No problem, I've cancelled that ticket. Anything else I can help with?`);
      return;
    }

    switch (ticketStep) {
      case 'title': {
        if (text.length < 3) {
          addBotMessage(`Could you give me a little more than that? Just a short summary of the problem.`);
          return;
        }
        setTicketForm((f) => ({ ...f, title: text }));
        setTicketStep('description');
        addBotMessage(`Got it. Can you describe it in a bit more detail? What happened, and on which screen?`);
        return;
      }
      case 'description': {
        if (text.length < 5) {
          addBotMessage(`A few more details would really help the team. What exactly went wrong?`);
          return;
        }
        setTicketForm((f) => ({ ...f, description: text }));
        setTicketStep('type');
        addBotMessage(`Thanks! What kind of request is this?`, 'text', undefined, meta.task_types);
        return;
      }
      case 'type': {
        const match = meta.task_types.find((t) => lower.includes(t.toLowerCase()));
        if (!match) {
          addBotMessage(`Please pick one of these:`, 'text', undefined, meta.task_types);
          return;
        }
        setTicketForm((f) => ({ ...f, task_type: match }));
        setTicketStep('priority');
        addBotMessage(`And how urgent is it?`, 'text', undefined, meta.priorities);
        return;
      }
      case 'priority': {
        const match = meta.priorities.find((p) => lower.includes(p.toLowerCase()));
        if (!match) {
          addBotMessage(`How urgent should I mark it?`, 'text', undefined, meta.priorities);
          return;
        }
        setTicketForm((f) => ({ ...f, priority: match }));
        setTicketStep('phone');
        addBotMessage(
          match === 'Fire'
            ? `🔥 Marked as Fire. What phone number can the team call you on?`
            : `What phone number can the team reach you on? You can skip this.`,
          'text',
          undefined,
          ['Skip']
        );
        return;
      }
      case 'phone': {
        const isSkip = SKIP_WORDS.includes(lower);
        if (!isSkip && !/^[+\d][\d\s-]{6,}$/.test(text.trim())) {
          addBotMessage(`That doesn't look like a phone number. Try again, or skip it.`, 'text', undefined, ['Skip']);
          return;
        }
        setTicketForm((f) => ({ ...f, requester_phone: isSkip ? '' : text.trim() }));
        setTicketStep('files');
        addBotMessage(
          `Would you like to add a screenshot? Use the 📎 button below, or just say no.`,
          'text',
          undefined,
          ['Attach a screenshot', 'No, send it']
        );
        return;
      }
      case 'files': {
        if (lower.includes('attach') || lower.includes('screenshot')) {
          fileInputRef.current?.click();
          return;
        }
        askConfirm(ticketForm, ticketFiles);
        return;
      }
      case 'confirm': {
        if (/^(y|yes|yeah|yep|ok|okay|sure|send|submit)/.test(lower) || lower.includes('try again')) {
          void submitTicket();
          return;
        }
        addBotMessage(`Just say "yes" to send it, or "cancel" to drop it.`, 'text', undefined, ['Yes, send it', 'Cancel']);
        return;
      }
    }
  };

  // Handle user sending a message
  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend ?? inputText).trim();
    if (!text) return;

    addUserMessage(text);
    if (!textToSend) setInputText('');

    // While collecting ticket details, every reply answers Beebo's current question
    if (ticketStep) {
      if (!submittingTicket) handleTicketReply(text);
      return;
    }

    const lower = text.toLowerCase();

    // Intent 1: Check ticket status / list tickets
    if (
      lower.includes('my ticket') ||
      lower.includes('check ticket') ||
      lower.includes('status') ||
      lower.includes('track') ||
      lower.includes('list requests')
    ) {
      if (!canRead) {
        addBotMessage("You don't have permission to view help desk requests. Please check with your administrator.");
        return;
      }
      setIsBotTyping(true);
      try {
        const res = await api.get<HelpDeskRequest[]>('/v1/help-desk/requests');
        const list = res.data || [];
        setRequests(list);
        if (list.length === 0) {
          addBotMessage('You currently have no submitted help desk requests.', 'text');
        } else {
          addBotMessage(
            `Here are your latest support requests (${list.length} total):`,
            'tickets_list',
            list
          );
        }
      } catch (err) {
        addBotMessage(
          `Could not fetch tickets from the Help Desk API: ${getApiErrorMessage(err)}. Is the Task Manager configured?`
        );
      } finally {
        setIsBotTyping(false);
      }
      return;
    }

    // Intent 2: Create / Submit Ticket
    if (
      lower.includes('create ticket') ||
      lower.includes('submit ticket') ||
      lower.includes('report error') ||
      lower.includes('report issue') ||
      lower.includes('report bug') ||
      lower.includes('new ticket') ||
      lower.includes('fire') ||
      lower.includes('urgent')
    ) {
      startTicketChat(text);
      return;
    }

    // Intent 3: FAQ & ERP knowledge matching
    const matchedFaq = FAQ_KNOWLEDGE_BASE.find((faq) =>
      faq.keywords.some((kw) => lower.includes(kw))
    );

    if (matchedFaq) {
      addBotMessage(
        `📌 **${matchedFaq.title}**\n\n${matchedFaq.summary}`,
        'faqs',
        matchedFaq
      );
      return;
    }

    // Intent 4: General greeting
    if (['hi', 'hello', 'hey', 'good morning', 'good afternoon', 'beebo', 'robo', 'robot'].includes(lower)) {
      addBotMessage(
        `Hello there! 👋 How can I help you today? You can choose one of the options below or ask me any question about HP-Kreethya.`,
        'text'
      );
      return;
    }

    // "Yes" right after Beebo offered to raise a ticket
    if (/^(yes|yeah|yep|ok|okay|sure)\b/.test(lower) || lower.includes('raise a ticket')) {
      const lastUserQuestion = [...messages].reverse().find((m) => m.sender === 'user')?.text;
      startTicketChat(lastUserQuestion);
      return;
    }

    if (['no', 'no thanks', 'nope', 'no thank you'].includes(lower)) {
      addBotMessage(`Okay! I'm here if you need anything else. 🙂`);
      return;
    }

    // Fallback: offer to turn the question into a ticket
    addBotMessage(
      `Hmm, I'm not sure about "${text}" yet. 🤔 Want me to raise a ticket so the support team can help?`,
      'text',
      undefined,
      canCreate ? ['Yes, raise a ticket', 'No thanks'] : undefined
    );
  };

  // Submit ticket to HelpDesk API
  const submitTicket = async () => {
    setSubmittingTicket(true);
    setIsBotTyping(true);
    try {
      const data = new FormData();
      data.append('title', ticketForm.title.trim());
      data.append('task_type', ticketForm.task_type);
      data.append('priority', ticketForm.priority);
      data.append('description', ticketForm.description.trim());

      if (ticketForm.requester_phone.trim()) {
        data.append('requester_phone', ticketForm.requester_phone.trim());
      }

      // Attach current page url
      const currentUrl = typeof window !== 'undefined' ? window.location.href : pathname;
      data.append('page_url', currentUrl);

      // Attach files
      ticketFiles.forEach((file) => {
        data.append('files[]', file);
      });

      const res = await api.postForm<HelpDeskRequest>('/v1/help-desk/requests', data);

      resetTicket();

      // Reload requests list
      loadHelpdeskData();

      // Add success message
      const createdRequest = res.data;
      addBotMessage(
        `Done! 🎉 I've sent ticket #${createdRequest?.id ?? ''} to the support team. They'll look at it shortly, and you can ask me "check my tickets" anytime.`,
        'ticket_success',
        createdRequest
      );
    } catch (err) {
      addBotMessage(
        `Oops, I couldn't send it: ${getApiErrorMessage(err, 'the Help Desk service did not respond')}. Shall I try again?`,
        'text',
        undefined,
        ['Try again', 'Cancel']
      );
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'];
    const newFiles: File[] = [];
    const problems: string[] = [];

    Array.from(e.target.files).forEach((file) => {
      if (!allowed.includes(file.type)) {
        problems.push(`${file.name} isn't an image or PDF`);
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        problems.push(`${file.name} is larger than 10 MB`);
        return;
      }
      if (ticketFiles.length + newFiles.length < 5) {
        newFiles.push(file);
      }
    });
    e.target.value = '';

    if (newFiles.length) {
      setTicketFiles((prev) => [...prev, ...newFiles]);
      addUserMessage(`📎 ${newFiles.map((f) => f.name).join(', ')}`);
    }
    const total = ticketFiles.length + newFiles.length;
    if (problems.length) {
      addBotMessage(`I couldn't add that: ${problems.join('; ')}. Only images and PDFs up to 10 MB work.`);
    } else if (newFiles.length && ticketStep === 'files') {
      addBotMessage(
        total >= 5 ? `Got it, that's the maximum of 5 files.` : `Got it! Add another, or shall I send the ticket?`,
        'text',
        undefined,
        total >= 5 ? ['Send it'] : ['Attach a screenshot', 'No, send it']
      );
    }
  };

  return (
    <>
      {/* ---------------- 3D ROBOT MASCOT IN RIGHT SIDE DOWN ---------------- */}
      <div
        className={`fixed right-5 z-40 print:hidden flex flex-col items-end select-none pointer-events-auto transition-[bottom] duration-700 ease-in-out ${
          isMinimized ? 'bottom-0' : 'bottom-5'
        }`}
      >
        {/* 3D Robot (stays mounted; when hidden it sinks underground and only its head peeks out) */}
        <div className="group relative" style={{ width: 120 }}>
          {/* Announcement speech bubble: pops out of Beebo when there is a new update */}
          {showNotice && latestUnread && (
            <div
              key={latestUnread.id}
              role="status"
              aria-live="polite"
              className="beebo-pop absolute bottom-full right-0 z-20 mb-2 w-72 max-w-[calc(100vw-2.5rem)]"
            >
              <div className="relative overflow-hidden rounded-2xl rounded-br-sm border border-indigo-200 bg-white shadow-2xl shadow-indigo-500/20">
                {/* Header strip with a moving shine */}
                <div className="relative flex items-center gap-2 overflow-hidden bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-500 px-3 py-2 text-white">
                  <span className="beebo-shine pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/40 to-transparent" />
                  <Megaphone className="beebo-bell h-4 w-4 shrink-0" />
                  <span className="text-xs font-bold tracking-wide">New update from Beebo</span>
                  {unread > 1 && (
                    <span className="ml-auto rounded-full bg-white/25 px-1.5 py-0.5 text-[10px] font-semibold">
                      +{unread - 1} more
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={dismissNotice}
                    aria-label="Dismiss update"
                    className={`${unread > 1 ? '' : 'ml-auto'} rounded-md p-0.5 text-white/80 transition hover:bg-white/20 hover:text-white`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => openUpdate(latestUnread.id)}
                  className="block w-full px-3 pt-2.5 text-left transition hover:bg-indigo-50/60"
                >
                  <span className="block text-sm font-semibold leading-snug text-slate-900 line-clamp-2 break-words">
                    {latestUnread.title}
                  </span>
                  {/* Preview only: first few non-empty lines, line breaks kept; "Read now" shows the rest */}
                  <span className="mt-1 block whitespace-pre-line text-xs leading-relaxed text-slate-600 line-clamp-3 break-words">
                    {latestUnread.message.split('\n').filter((l) => l.trim()).slice(0, 3).join('\n')}
                  </span>
                  <span className="mt-1 block text-[10px] text-slate-400">
                    {new Date(latestUnread.created_at).toLocaleString()}
                  </span>
                </button>

                <div className="flex items-center gap-2 px-3 pb-3 pt-2">
                  <button
                    type="button"
                    onClick={() => openUpdate(latestUnread.id)}
                    className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 active:scale-95"
                  >
                    Read now <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={dismissNotice}
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 active:scale-95"
                  >
                    Later
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Soft glow behind Beebo while there are unread updates */}
          {unread > 0 && !isMinimized && (
            <span
              aria-hidden
              className="beebo-halo pointer-events-none absolute inset-x-2 bottom-2 top-6 -z-10 rounded-full bg-indigo-400/40 blur-2xl"
            />
          )}

          {/* Bell badge with the unread count */}
          {unread > 0 && (
            <button
              type="button"
              aria-label={`Open ${unread} unread Beebo updates`}
              title={`${unread} unread update${unread > 1 ? 's' : ''}`}
              className="absolute right-0 top-0 z-10 flex items-center justify-center transition hover:scale-110 active:scale-95"
              onClick={() => openUpdate()}
            >
              <span className="absolute inset-0 animate-ping rounded-full bg-indigo-500/50" />
              <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg ring-2 ring-white">
                <BellRing className="beebo-bell h-4 w-4" />
              </span>
              <span
                key={unread}
                className="beebo-count-bump absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white ring-2 ring-white"
              >
                {unread > 9 ? '9+' : unread}
              </span>
            </button>
          )}

          {/* "Ask me" bubble, only while hovering */}
          {!isMinimized && !isOpen && !showNotice && (
            <div className="pointer-events-none absolute bottom-full right-2 mb-1 whitespace-nowrap rounded-2xl rounded-br-sm border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-lg opacity-0 translate-y-1 transition-all duration-200 group-hover:opacity-100 group-hover:translate-y-0">
              Hi! Ask me anything 👋
            </div>
          )}

          {/* Hide button, only while hovering */}
          {!isMinimized && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsMinimized(true);
              }}
              title="Hide Beebo"
              aria-label="Hide Beebo"
              className="absolute left-0 top-2 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-500 shadow opacity-0 transition-opacity duration-200 hover:text-slate-800 group-hover:opacity-100 focus:opacity-100"
            >
              <Minus className="h-3 w-3" />
            </button>
          )}

          {/* Clipping window: its bottom edge is the "ground". Shrinking its height sinks the robot. */}
          <div
            onClick={isMinimized ? () => setIsMinimized(false) : toggleChat}
            title={isMinimized ? 'Click to bring Beebo back up' : isOpen ? 'Close chat' : 'Chat with Beebo'}
            className={`relative cursor-pointer overflow-hidden transition-[height,transform] duration-700 ease-in-out ${
              isMinimized ? 'h-[64px] hover:h-[72px]' : 'h-[130px] hover:scale-105 active:scale-95'
            }`}
            style={{ width: 120 }}
          >
            <div className="absolute left-0 top-0" style={{ width: 120, height: 130 }}>
              <RobotMascot
                size={120}
                accent="#10b981"
                interactive={true}
                shadow={true}
                autoWave={true}
                jetpack={true}
                jetColor="#059669"
                control={robotControl}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ---------------- CHATBOT INTERFACE POPOVER ---------------- */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Help Desk Chatbot"
          style={{ width: chatSize.width, height: chatSize.height }}
          className="fixed bottom-24 right-5 z-50 flex max-h-[calc(100vh-7rem)] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-2xl backdrop-blur-xl animate-in fade-in slide-in-from-bottom-5 duration-250 print:hidden"
        >
          {/* Resize handle: drag the top-left corner to grow or shrink the window. */}
          <span
            role="separator"
            aria-label="Resize chat window"
            title="Drag to resize"
            onPointerDown={startChatResize}
            onDoubleClick={() => setChatSize(CHAT_DEFAULT_SIZE)}
            className="absolute left-0 top-0 z-10 hidden h-5 w-5 cursor-nwse-resize touch-none sm:block"
          >
            <span className="absolute left-1.5 top-1.5 h-2.5 w-2.5 rounded-tl-md border-l-2 border-t-2 border-white/50 transition hover:border-white" />
          </span>

          {/* Header */}
          <div className="relative flex items-center justify-between bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 px-4 py-3.5 text-white shadow-sm">
            <div className="flex items-center gap-2.5">
              <div className="relative flex h-9 w-9 items-center justify-center rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 text-white shadow-md">
                <Bot className="h-5 w-5" />
                <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-slate-950 bg-emerald-400" />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <h3 className="text-sm font-bold tracking-tight">Beebo Help Desk</h3>
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-300">
                    Live
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 flex items-center gap-1">
                  Connected to Help Desk API
                  {helpdeskConfigured === false && (
                    <span className="text-amber-300">(Offline mode)</span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={loadHelpdeskData}
                disabled={loadingRequests}
                title="Refresh requests"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
              >
                <RefreshCw className={`h-4 w-4 ${loadingRequests ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={toggleChatExpanded}
                title={isExpanded ? 'Restore size' : 'Enlarge chat'}
                aria-label={isExpanded ? 'Restore chat size' : 'Enlarge chat'}
                className="hidden rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white sm:inline-flex"
              >
                {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close chatbot"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Quick Sub-Navigation Tabs */}
          <div className="flex flex-wrap items-center border-b border-slate-100 bg-slate-50/90 px-3 py-1.5 text-xs font-semibold text-slate-600 gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                activeTab === 'chat'
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/70 font-bold'
                  : 'hover:text-slate-900'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5 text-indigo-500" />
              <span>Chat & Assist</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('tickets');
                loadHelpdeskData();
              }}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                activeTab === 'tickets'
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/70 font-bold'
                  : 'hover:text-slate-900'
              }`}
            >
              <Ticket className="h-3.5 w-3.5 text-emerald-500" />
              <span>My Tickets</span>
              {requests.length > 0 && (
                <span className="rounded-full bg-slate-200 px-1.5 py-0.2 text-[10px] text-slate-700">
                  {requests.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('faqs')}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                activeTab === 'faqs'
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/70 font-bold'
                  : 'hover:text-slate-900'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5 text-amber-500" />
              <span>ERP Guides</span>
            </button>
            {canSeeUpdates && (
              <button
                type="button"
                onClick={() => setActiveTab('updates')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                  activeTab === 'updates'
                    ? 'bg-white text-slate-900 shadow-sm border border-slate-200/70 font-bold'
                    : 'hover:text-slate-900'
                }`}
              >
                <Bell className={`h-3.5 w-3.5 text-violet-500 ${unread > 0 ? 'beebo-bell' : ''}`} />
                <span>Updates</span>
                {unread > 0 && (
                  <span
                    key={unread}
                    className="beebo-count-bump rounded-full bg-rose-500 px-1.5 py-0.2 text-[10px] font-bold text-white"
                  >
                    {unread}
                  </span>
                )}
              </button>
            )}
          </div>

          {activeTab === 'updates' && canSeeUpdates && (
            <section aria-label="System updates" className="flex flex-1 flex-col overflow-hidden bg-slate-50/50 p-4 text-sm text-slate-800">
              <div className="flex items-center justify-between pb-3">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">System Updates</h4>
                  <p className="text-[11px] text-slate-500">
                    {unread > 0 ? `${unread} new update${unread > 1 ? 's' : ''} for you` : "You're all caught up 🎉"}
                  </p>
                </div>
                {unread > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    disabled={markingAll}
                    className="flex items-center gap-1 rounded-xl border border-indigo-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 shadow-sm transition hover:bg-indigo-50 active:scale-95 disabled:opacity-50"
                  >
                    {markingAll ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
                    Mark all read
                  </button>
                )}
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto pr-0.5">
                {updatesError && (
                  <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">
                    {updatesError}{' '}
                    <button className="font-semibold underline" onClick={() => setRefreshUpdates(n => n + 1)}>Retry</button>
                  </p>
                )}
                {!updatesError && !updates && (
                  <div className="flex h-40 flex-col items-center justify-center gap-2 text-xs text-slate-500">
                    <LoaderCircle className="h-6 w-6 animate-spin text-indigo-600" />
                    <span>Loading updates…</span>
                  </div>
                )}
                {updates?.length === 0 && (
                  <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-slate-500">
                    <Bell className="mb-2 h-8 w-8 text-slate-300" />
                    <p className="text-xs font-semibold text-slate-800">No system updates yet</p>
                    <p className="mt-1 text-[11px]">Beebo will pop up when there is news.</p>
                  </div>
                )}
                {updates?.map((item, i) => {
                  const expanded = expandedUpdate === item.id;
                  return (
                    <article
                      key={item.id}
                      style={{ animationDelay: `${Math.min(i, 8) * 60}ms` }}
                      className={`beebo-item-in relative overflow-hidden rounded-2xl border bg-white shadow-xs transition hover:-translate-y-0.5 hover:shadow-md ${
                        item.is_read ? 'border-slate-200' : 'border-indigo-200 ring-1 ring-indigo-100'
                      }`}
                    >
                      {!item.is_read && <span className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-indigo-500 to-violet-500" />}
                      <button
                        type="button"
                        className="flex w-full items-start gap-2.5 p-3 pl-4 text-left"
                        aria-expanded={expanded}
                        onClick={() => {
                          setExpandedUpdate(expanded ? null : item.id);
                          if (!expanded && !item.is_read) void markUpdateRead(item.id);
                        }}
                      >
                        <span
                          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                            item.is_read ? 'bg-slate-100 text-slate-400' : 'bg-indigo-100 text-indigo-600'
                          }`}
                        >
                          <Megaphone className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className={`block break-words text-xs ${item.is_read ? 'font-medium text-slate-700' : 'font-bold text-slate-900'}`}>
                              {item.title}
                            </span>
                            {!item.is_read && (
                              <span className="relative flex h-2 w-2 shrink-0">
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400 opacity-75" />
                                <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-500" />
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-[10px] text-slate-500">
                            {new Date(item.created_at).toLocaleString()}
                            {!item.is_read && <span className="ml-1.5 rounded-full bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">New</span>}
                          </span>
                          {!expanded && (
                            <span className="mt-1 block text-[11px] text-slate-500 line-clamp-1 break-words">
                              {item.message.split('\n').find((l) => l.trim()) ?? ''}
                            </span>
                          )}
                        </span>
                        <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-slate-400 transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`} />
                      </button>
                      {/* Smooth expand: grid rows animate from 0fr to 1fr */}
                      <div className={`grid transition-[grid-template-rows] duration-300 ease-out ${expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                        <div className="overflow-hidden">
                          <p className="mx-4 mb-3 whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                            {item.message}
                          </p>
                        </div>
                      </div>
                      {readError === item.id && !item.is_read && (
                        <p role="alert" className="mx-4 mb-3 text-[11px] text-rose-700">
                          Couldn’t save read status.{' '}
                          <button className="font-semibold underline" onClick={() => void markUpdateRead(item.id)}>Retry</button>
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Tab 1: Interactive Chat */}
          {activeTab === 'chat' && (
            <div className="flex flex-1 flex-col overflow-hidden bg-slate-50/50">
              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {chatMessages.map((msg, idx) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-end gap-2 max-w-[88%]">
                      {msg.sender === 'bot' && (
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                          <Bot className="h-3.5 w-3.5" />
                        </div>
                      )}
                      <div
                        className={`rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm ${
                          msg.sender === 'user'
                            ? 'bg-indigo-600 text-white rounded-br-xs'
                            : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-xs'
                        }`}
                      >
                        <p className="whitespace-pre-line">{msg.text}</p>

                        {/* Rich Content: Ticket Success Card */}
                        {msg.type === 'ticket_success' && msg.data && (
                          <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-emerald-900">
                                Request #{msg.data.id}
                              </span>
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                {msg.data.status || 'Pending'}
                              </span>
                            </div>
                            <p className="font-medium text-slate-700 line-clamp-2">{msg.data.title}</p>
                            <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                              <span>Priority: {msg.data.priority}</span>
                              <button
                                type="button"
                                onClick={() => setActiveTab('tickets')}
                                className="font-semibold text-emerald-700 hover:underline flex items-center gap-0.5"
                              >
                                View in Tickets <ChevronRight className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Rich Content: Tickets List */}
                        {msg.type === 'tickets_list' && Array.isArray(msg.data) && (
                          <div className="mt-2.5 space-y-2">
                            {msg.data.slice(0, 3).map((t: HelpDeskRequest) => (
                              <div
                                key={t.id}
                                className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 text-xs hover:border-indigo-200 transition"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-slate-900">#{t.id} {t.title}</span>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      t.progress === 'Completed'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : t.progress === 'In Progress'
                                          ? 'bg-indigo-100 text-indigo-800'
                                          : 'bg-amber-100 text-amber-800'
                                    }`}
                                  >
                                    {t.progress}
                                  </span>
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
                                  <span>{t.task_type} · {t.priority}</span>
                                  <span>{new Date(t.created_at).toLocaleDateString()}</span>
                                </div>
                              </div>
                            ))}
                            <button
                              type="button"
                              onClick={() => setActiveTab('tickets')}
                              className="w-full text-center text-xs font-semibold text-indigo-600 hover:underline pt-1"
                            >
                              View all {msg.data.length} tickets →
                            </button>
                          </div>
                        )}

                        {/* Rich Content: FAQs knowledge preview */}
                        {msg.type === 'faqs' && msg.data && (
                          <div className="mt-2.5 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 space-y-2 text-xs">
                            <ol className="list-decimal pl-4 space-y-1 text-slate-700">
                              {msg.data.steps.map((st: string, idx: number) => (
                                <li key={idx}>{st}</li>
                              ))}
                            </ol>
                            {msg.data.link && (
                              <div className="pt-1">
                                <Link
                                  href={msg.data.link}
                                  onClick={() => setIsOpen(false)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:text-indigo-800"
                                >
                                  <span>{msg.data.linkText || 'Open Page'}</span>
                                  <ArrowRight className="h-3 w-3" />
                                </Link>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="mt-1 px-8 text-[10px] text-slate-400">{msg.time}</span>

                    {/* Quick replies: only for the latest bot message */}
                    {msg.sender === 'bot' &&
                      msg.options &&
                      msg.options.length > 0 &&
                      idx === chatMessages.length - 1 &&
                      !isBotTyping && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5 pl-8">
                          {msg.options.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={submittingTicket}
                              onClick={() => handleSendMessage(opt)}
                              className="rounded-full border border-indigo-200 bg-white px-3 py-1 text-[11px] font-medium text-indigo-700 shadow-sm transition hover:bg-indigo-50 disabled:opacity-50"
                            >
                              {opt === 'Fire' ? '🔥 Fire' : opt}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>
                ))}

                {isBotTyping && (
                  <div className="flex items-center gap-2">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                      <Bot className="h-3.5 w-3.5" />
                    </div>
                    <div className="rounded-2xl bg-white border border-slate-200/80 px-3 py-2 text-xs text-slate-500 shadow-sm flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-500" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-500 [animation-delay:0.2s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-500 [animation-delay:0.4s]" />
                      <span className="text-[11px] text-slate-400 ml-1">Beebo is thinking...</span>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Suggested Quick Prompt Chips */}
              <div className="border-t border-slate-100 bg-white/80 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5 pb-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleSendMessage('Submit ticket')}
                    className="flex shrink-0 items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50/60 px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-100 transition"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Submit Ticket</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendMessage('Check my ticket status')}
                    className="flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/60 px-2.5 py-1 font-medium text-emerald-700 hover:bg-emerald-100 transition"
                  >
                    <Ticket className="h-3 w-3" />
                    <span>My Requests</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendMessage('How to create HP agreement?')}
                    className="flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-100 transition"
                  >
                    <Sparkles className="h-3 w-3 text-amber-500" />
                    <span>HP Contract Help</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendMessage('How to collect due payment?')}
                    className="flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-100 transition"
                  >
                    <span>Due Collection</span>
                  </button>
                </div>
              </div>

              {/* Chat Input Bar */}
              <div className="border-t border-slate-200/80 bg-white p-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendMessage();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,application/pdf"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {ticketStep && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach a screenshot or PDF"
                      aria-label="Attach a screenshot or PDF"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-indigo-600 transition"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>
                  )}
                  <input
                    type="text"
                    disabled={submittingTicket}
                    placeholder={
                      ticketStep === 'phone'
                        ? 'Type your phone number, or "skip"…'
                        : ticketStep
                          ? 'Type your answer… (or "cancel")'
                          : 'Ask Beebo or describe an issue...'
                    }
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100 transition"
                  />
                  <button
                    type="submit"
                    disabled={!inputText.trim()}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm hover:bg-indigo-700 disabled:opacity-40 transition"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* Tab 2: Tickets List & Live Status */}
          {activeTab === 'tickets' && (
            <div className="flex flex-1 flex-col overflow-hidden bg-slate-50/50 p-4">
              <div className="flex items-center justify-between pb-3">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">Your Help Desk Requests</h4>
                  <p className="text-[11px] text-slate-500">Track task progress from the Task Manager</p>
                </div>
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('chat');
                      if (!ticketStep) handleSendMessage('Create ticket');
                    }}
                    className="flex items-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New Ticket</span>
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5">
                {loadingRequests ? (
                  <div className="flex h-40 flex-col items-center justify-center text-xs text-slate-500 gap-2">
                    <LoaderCircle className="h-6 w-6 animate-spin text-indigo-600" />
                    <span>Loading your requests...</span>
                  </div>
                ) : requests.length === 0 ? (
                  <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-slate-500">
                    <LifeBuoy className="h-8 w-8 text-slate-300 mb-2" />
                    <p className="text-xs font-semibold text-slate-800">No requests filed yet</p>
                    <p className="text-[11px] text-slate-500 mt-1 max-w-[240px]">
                      Encounter an issue or need a modification? Submit a ticket anytime.
                    </p>
                    {canCreate && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('chat');
                          if (!ticketStep) handleSendMessage('Create ticket');
                        }}
                        className="mt-3 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Create First Request
                      </button>
                    )}
                  </div>
                ) : (
                  requests.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-indigo-200 transition"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-slate-900 text-xs">#{r.id}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                                TYPE_COLORS[r.task_type] || 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {r.task_type}
                            </span>
                            {r.priority === 'Fire' && (
                              <span className="flex items-center gap-0.5 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                                <Flame className="h-3 w-3" /> Fire
                              </span>
                            )}
                          </div>
                          <h5 className="mt-1 text-xs font-semibold text-slate-800 leading-snug">
                            {r.title}
                          </h5>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-1 text-[10px] font-semibold shrink-0 ${
                            r.progress === 'Completed'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : r.progress === 'In Progress'
                                ? 'bg-violet-50 text-violet-700 border border-violet-200'
                                : r.progress === 'Rejected'
                                  ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}
                        >
                          {r.progress}
                        </span>
                      </div>

                      {r.description && (
                        <p className="mt-2 text-[11px] text-slate-600 line-clamp-2 bg-slate-50/80 p-2 rounded-xl">
                          {r.description}
                        </p>
                      )}

                      {r.rejection_reason && (
                        <div className="mt-2 rounded-xl bg-rose-50 p-2 text-[11px] text-rose-700">
                          <p className="font-semibold">Rejection reason:</p>
                          <p>{r.rejection_reason}</p>
                        </div>
                      )}

                      <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-100">
                        <span>Created: {new Date(r.created_at).toLocaleDateString()}</span>
                        {r.task_number && (
                          <span className="font-medium text-slate-600">Task #{r.task_number}</span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Tab 3: System FAQs & Guides */}
          {activeTab === 'faqs' && (
            <div className="flex flex-1 flex-col overflow-hidden bg-slate-50/50 p-4">
              <div className="pb-2">
                <h4 className="text-xs font-bold text-slate-900">ERP Knowledge Base</h4>
                <p className="text-[11px] text-slate-500">Quick answers to common system workflows</p>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5">
                {FAQ_KNOWLEDGE_BASE.map((faq, i) => (
                  <div
                    key={i}
                    className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs hover:border-indigo-200 transition"
                  >
                    <h5 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <HelpCircle className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                      <span>{faq.title}</span>
                    </h5>
                    <p className="mt-1 text-[11px] text-slate-600">{faq.summary}</p>
                    <div className="mt-2.5 flex items-center justify-between pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('chat');
                          addBotMessage(`📌 **${faq.title}**\n\n${faq.summary}`, 'faqs', faq);
                        }}
                        className="text-[11px] font-semibold text-emerald-600 hover:text-emerald-700"
                      >
                        Ask Beebo about this →
                      </button>
                      <Link
                        href={faq.link}
                        onClick={() => setIsOpen(false)}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline flex items-center gap-0.5"
                      >
                        <span>{faq.linkText}</span>
                        <ChevronRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export default HelpDeskRobotCompanion;
