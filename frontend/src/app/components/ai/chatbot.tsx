import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, X, Send, Mic, Bot } from 'lucide-react';
import { useLanguage } from '../../context/language-context';
import { cn } from '../ui/utils';
import { assistantApi, type ApiProduct, type Lang } from '../../lib/api';
import { fromApi, type Product } from '../../data/products';

interface Message {
  id: string;
  text: string;
  sender: 'user' | 'ai';
  timestamp: Date;
  /** Товары из каталога, которые помощник нашёл по вопросу. */
  products?: ApiProduct[];
  /** Готовые вопросы, которые можно нажать вместо ввода. */
  suggestions?: string[];
}

interface AIChatbotProps {
  /** Открыть карточку товара из ответа помощника. */
  onOpenProduct?: (product: Product) => void;
}

const SPEECH_LANG: Record<Lang, string> = { PL: 'pl-PL', UA: 'uk-UA', RU: 'ru-RU', EN: 'en-GB' };
const TIME_LOCALE: Record<Lang, string> = { PL: 'pl-PL', UA: 'uk-UA', RU: 'ru-RU', EN: 'en-GB' };

// Распознавание речи встроено в браузеры на движке Chromium и в Safari; в типах DOM его нет.
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};
const SpeechRecognitionCtor: (new () => SpeechRecognitionLike) | undefined =
  typeof window !== 'undefined'
    ? ((window as unknown as Record<string, unknown>).SpeechRecognition as new () => SpeechRecognitionLike) ??
      ((window as unknown as Record<string, unknown>).webkitSpeechRecognition as new () => SpeechRecognitionLike)
    : undefined;

const nameIn = (p: ApiProduct, lang: Lang) => p.nameI18n[lang] ?? p.nameI18n.PL ?? p.name;

/** Когда товары показаны карточками, перечень «• …» в тексте их только дублирует. */
const displayText = (m: Message) =>
  m.products && m.products.length > 0
    ? m.text
        .split('\n')
        .filter((line) => !line.startsWith('• '))
        .join('\n')
    : m.text;

export const AIChatbot: React.FC<AIChatbotProps> = ({ onOpenProduct }) => {
  const { t, language } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const greeting = (): Message => ({ id: 'hello', text: t('assistantHello'), sender: 'ai', timestamp: new Date() });
  const [messages, setMessages] = useState<Message[]>(() => [greeting()]);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const bottomRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Пока разговор не начат, приветствие следует за языком интерфейса (раньше было всегда польским).
  useEffect(() => {
    setMessages((prev) => (prev.length === 1 && prev[0]!.id === 'hello' ? [greeting()] : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  // Новое сообщение всегда в поле зрения.
  useEffect(() => {
    bottomRefs.current.forEach((el) => el?.scrollIntoView({ behavior: 'smooth', block: 'end' }));
  }, [messages, isTyping, isOpen]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || isTyping) return;

    setMessages((prev) => [...prev, { id: `u${Date.now()}`, text, sender: 'user', timestamp: new Date() }]);
    setInputText('');
    setIsTyping(true);

    try {
      // Ответ собирает сервер: распознаёт вопрос и берёт данные из каталога.
      const reply = await assistantApi.ask(text, language);
      setMessages((prev) => [
        ...prev,
        {
          id: `a${Date.now()}`,
          text: reply.text,
          sender: 'ai',
          timestamp: new Date(),
          products: reply.products,
          suggestions: reply.suggestions,
        },
      ]);
    } catch {
      setMessages((prev) => [...prev, { id: `e${Date.now()}`, text: t('assistantOffline'), sender: 'ai', timestamp: new Date() }]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleSend = () => void send(inputText);

  const toggleVoice = () => {
    if (!SpeechRecognitionCtor) return;
    if (isListening) {
      recognition.current?.stop();
      return;
    }
    const rec = new SpeechRecognitionCtor();
    rec.lang = SPEECH_LANG[language];
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript ?? '';
      if (transcript) void send(transcript);
    };
    rec.onend = () => setIsListening(false);
    rec.onerror = () => setIsListening(false);
    recognition.current = rec;
    setIsListening(true);
    rec.start();
  };

  const openProduct = (p: ApiProduct) => {
    if (!onOpenProduct) return;
    onOpenProduct(fromApi(p));
    setIsOpen(false);
  };

  const renderMessages = (slot: number) => (
    <>
      {messages.map((message) => (
        <div key={message.id} className={cn('flex', message.sender === 'user' ? 'justify-end' : 'justify-start')}>
          <div
            className={cn(
              'max-w-[85%] rounded-2xl px-4 py-2',
              message.sender === 'user'
                ? 'bg-primary text-primary-foreground'
                : 'bg-card text-foreground border border-border shadow-sm',
            )}
          >
            <p className="text-sm whitespace-pre-line">{displayText(message)}</p>

            {/* Карточки найденных товаров — по нажатию открывается карточка в каталоге */}
            {message.products && message.products.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {message.products.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openProduct(p)}
                    disabled={!onOpenProduct}
                    title={t('openProduct')}
                    className="w-full flex items-center gap-2 p-2 rounded-lg bg-background border border-border hover:border-primary hover:bg-primary/5 transition-colors text-left disabled:cursor-default"
                  >
                    <span className="text-xl leading-none">{p.emoji ?? '📦'}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-xs font-semibold truncate">{nameIn(p, language)}</span>
                      <span className="block text-[11px] text-muted-foreground truncate">{p.supplier?.name}</span>
                    </span>
                    <span className="text-xs font-bold text-primary whitespace-nowrap">
                      {p.price ? `${p.price.amount.toFixed(2)} zł` : '—'}
                      <span className="font-normal text-muted-foreground">/{p.unit}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}

            <span className="text-xs opacity-70 mt-1 block">
              {message.timestamp.toLocaleTimeString(TIME_LOCALE[language], { hour: '2-digit', minute: '2-digit' })}
            </span>

            {/* Подсказки — готовые вопросы */}
            {message.suggestions && message.suggestions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {message.suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="px-2.5 py-1 rounded-full text-xs bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ))}

      {isTyping && (
        <div className="flex justify-start">
          <div className="rounded-2xl px-4 py-2 bg-card border border-border shadow-sm text-sm text-muted-foreground flex items-center gap-2">
            <span className="flex gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.3s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.15s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" />
            </span>
            {t('assistantTyping')}
          </div>
        </div>
      )}
      <div ref={(el) => { bottomRefs.current[slot] = el; }} />
    </>
  );

  const micButton = (size: 'sm' | 'md') => (
    <button
      type="button"
      onClick={toggleVoice}
      disabled={!SpeechRecognitionCtor}
      title={!SpeechRecognitionCtor ? t('voiceUnsupported') : isListening ? t('voiceListening') : t('voiceInput')}
      aria-label={t('voiceInput')}
      className={cn(
        'rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
        size === 'md' ? 'p-3' : 'p-2',
        isListening ? 'bg-red-500 text-white animate-pulse' : 'text-primary hover:bg-accent',
      )}
    >
      <Mic className={size === 'md' ? 'w-5 h-5' : 'w-4 h-4'} />
    </button>
  );

  return (
    <>
      {/* Floating Button with AI Glow */}
      {!isOpen && (
        <button
          onClick={() => setIsOpen(true)}
          aria-label={t('aiConcierge')}
          className="fixed bottom-20 lg:bottom-6 right-6 w-14 h-14 bg-gradient-to-r from-primary to-purple-600 dark:to-purple-400 text-white rounded-full shadow-lg hover:shadow-2xl transition-all flex items-center justify-center z-40 animate-pulse hover:animate-none hover:scale-110"
          style={{
            boxShadow: '0 0 30px rgba(139, 92, 246, 0.4)',
          }}
        >
          <MessageCircle className="w-6 h-6" />
        </button>
      )}

      {/* Chat Panel - Mobile (Full Screen) */}
      {isOpen && (
        <div className="lg:hidden fixed inset-0 bg-background z-50 flex flex-col">
          {/* Header with AI Glow */}
          <div className="flex items-center justify-between p-4 bg-gradient-to-r from-primary to-purple-600 dark:to-purple-400 text-white shadow-lg">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center backdrop-blur-sm">
                <Bot className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-semibold">{t('aiConcierge')}</h3>
                <p className="text-xs opacity-90 flex items-center gap-1">
                  <span className="w-2 h-2 bg-green-300 rounded-full animate-pulse"></span>
                  Online
                </p>
              </div>
            </div>
            <button onClick={() => setIsOpen(false)} className="p-2 hover:bg-white/10 rounded-lg transition-colors">
              <X className="w-6 h-6" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 min-h-0">{renderMessages(0)}</div>

          {/* Input - Fixed at bottom */}
          <div className="p-4 border-t border-border bg-card shrink-0">
            <div className="flex items-center gap-2">
              {micButton('md')}
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                placeholder={isListening ? t('voiceListening') : t('typeMessage')}
                maxLength={500}
                className="flex-1 px-4 py-2 bg-background border border-input rounded-full focus:outline-none focus:ring-2 focus:ring-ring text-foreground"
              />
              <button
                onClick={handleSend}
                disabled={isTyping || !inputText.trim()}
                className="p-3 bg-primary text-primary-foreground rounded-full hover:opacity-90 transition-all disabled:opacity-50"
              >
                <Send className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Chat Panel - Desktop (Side Panel) */}
      {isOpen && (
        <div className="hidden lg:flex fixed bottom-6 right-6 w-96 h-[600px] max-h-[calc(100dvh-3rem)] bg-card rounded-2xl shadow-2xl z-50 flex-col overflow-hidden border border-border">
          {/* Header with AI Glow */}
          <div className="flex items-center justify-between p-4 bg-gradient-to-r from-primary to-purple-600 dark:to-purple-400 text-white shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center backdrop-blur-sm">
                <Bot className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-semibold">{t('aiConcierge')}</h3>
                <p className="text-xs opacity-90 flex items-center gap-1">
                  <span className="w-2 h-2 bg-green-300 rounded-full animate-pulse"></span>
                  Online
                </p>
              </div>
            </div>
            <button onClick={() => setIsOpen(false)} className="p-2 hover:bg-white/10 rounded-lg transition-colors">
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-background min-h-0">{renderMessages(1)}</div>

          {/* Input - Fixed at bottom */}
          <div className="p-4 border-t border-border bg-card shrink-0">
            <div className="flex items-center gap-2">
              {micButton('sm')}
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                placeholder={isListening ? t('voiceListening') : t('typeMessage')}
                maxLength={500}
                className="flex-1 px-3 py-2 text-sm bg-background border border-input rounded-full focus:outline-none focus:ring-2 focus:ring-ring text-foreground"
              />
              <button
                onClick={handleSend}
                disabled={isTyping || !inputText.trim()}
                className="p-2 bg-primary text-primary-foreground rounded-full hover:opacity-90 transition-all disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
