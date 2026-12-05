import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isSameAccount } from '@/lib/account'
import { formatError } from '@/lib/error'
import { getEventAuthorPubkey } from '@/lib/event'
import { getNipCdExecutor, getNipCdPostKind } from '@/lib/nip-cd'
import {
  getPostAccountPreviewPubkey,
  isEphemeralPostAccount,
  isPostAccountSignable,
  resolvePostAccount,
  restorePostAccount
} from '@/lib/post-account'
import DraftsButton from './DraftsButton'
import {
  collectCustomEmojisInText,
  collectImetaTagsForUrls,
  rehydrateDraftRuntime
} from '@/lib/post-draft'
import {
  createReplyDraftEvent,
  createHighlightDraftEvent,
  createPollDraftEvent,
  createShortTextNoteDraftEvent
} from '@/lib/draft-event'
import { randomId } from '@/lib/utils'
import { getDefaultRelayUrls } from '@/lib/relay'
import storage from '@/services/local-storage.service'
import { useNostr } from '@/providers/NostrProvider'
import mediaUpload from '@/services/media-upload.service'
import postDraftService from '@/services/post-draft.service'
import { TAccount, TPollCreateData, TPostTargetItem } from '@/types'
import { TPostDraftUnsigned } from '@/types/post-draft'
import { Content } from '@tiptap/react'
import { CircleHelp, FilePenLine, ImageUp, ListTodo, Lock, Settings, Smile, X } from 'lucide-react'
import { Event } from 'nostr-tools'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import ExpressionPickerDialog from '../ExpressionPickerDialog'
import Mentions from './Mentions'
import ParentEventPreview from './ParentEventPreview'
import PollEditor from './PollEditor'
import PostOptions from './PostOptions'
import PostRelaySelector from './PostRelaySelector'
import PostTextarea, { TPostTextareaHandle } from './PostTextarea'
import type { TNipCdEditorContext } from './PostTextarea/NipCd/suggestion'
import Uploader from './Uploader'

export type TPostContentHandle = {
  isDirty: () => boolean
  saveDraft: () => Promise<TPostDraftUnsigned | undefined>
  hasPersistedDraft: () => boolean
}

type Props = {
  defaultContent?: string
  parentStuff?: Event | string
  close: () => void
  requestClose?: () => void
  onOpenDrafts?: () => void
  onOpenArticle?: () => void
  onParentClick?: (parentEvent: Event) => void
  openFrom?: string[]
  highlightedText?: string
  initialDraft?: TPostDraftUnsigned
}

const PostContent = forwardRef<TPostContentHandle, Props>(function PostContent(
  {
    defaultContent = '',
    parentStuff: parentStuffProp,
    close,
    requestClose,
    onOpenDrafts,
    onOpenArticle,
    onParentClick,
    openFrom,
    highlightedText,
    initialDraft
  },
  ref
) {
  const { t } = useTranslation()
  const { pubkey, checkLogin, account, getSignerForAccount } = useNostr()

  // Which account this note will be published as. Defaults to the active account,
  // but can be temporarily switched without changing the logged-in account. An
  // anonymous draft restores as a fresh, non-persisted nsec account.
  const initialIsAnonymous = initialDraft?.isAnonymous ?? false
  const [postAsAccount, setPostAsAccount] = useState<TAccount | null>(() =>
    restorePostAccount(initialIsAnonymous, account, initialDraft?.pubkey ?? pubkey ?? undefined)
  )
  // Reset the selection whenever the active account changes (e.g. user switches
  // accounts globally while the editor stays mounted).
  const activeAccountRef = useRef(account)
  useEffect(() => {
    if (isSameAccount(activeAccountRef.current, account)) return
    activeAccountRef.current = account
    setPostAsAccount(account)
  }, [account])

  const initialParentStuff = useMemo<Event | string | undefined>(() => {
    if (initialDraft?.parentEvent) return initialDraft.parentEvent
    if (initialDraft?.parentEventCoordinate) return initialDraft.parentEventCoordinate
    return parentStuffProp
  }, [initialDraft, parentStuffProp])

  const initialContent = useMemo<Content | undefined>(() => {
    if (initialDraft) return initialDraft.tiptapJson as Content
    return defaultContent
  }, [initialDraft, defaultContent])

  const draftIdRef = useRef<string>(initialDraft?.id ?? randomId())
  const draftCreatedAtRef = useRef<number>(initialDraft?.createdAt ?? Date.now())
  const hasPersistedRef = useRef<boolean>(!!initialDraft)

  // Rehydrate runtime (imeta tags, custom emojis) before editor mounts content
  const rehydrated = useRef(false)
  if (initialDraft && !rehydrated.current) {
    rehydrateDraftRuntime(initialDraft)
    rehydrated.current = true
  }

  const [text, setText] = useState('')
  const textareaRef = useRef<TPostTextareaHandle>(null)
  const [uploadProgresses, setUploadProgresses] = useState<
    { file: File; progress: number; cancel: () => void }[]
  >([])
  const parentEvent = useMemo(
    () =>
      initialParentStuff && typeof initialParentStuff !== 'string' ? initialParentStuff : undefined,
    [initialParentStuff]
  )
  const [showMoreOptions, setShowMoreOptions] = useState(false)
  const [addClientTag, setAddClientTag] = useState(
    initialDraft?.addClientTag ?? storage.getAddClientTag()
  )
  const [mentions, setMentions] = useState<string[]>(initialDraft?.mentions ?? [])
  const [mentionsResolvedFor, setMentionsResolvedFor] = useState<string | null>(null)
  const [isNsfw, setIsNsfw] = useState(initialDraft?.isNsfw ?? false)
  const [isPoll, setIsPoll] = useState(initialDraft?.isPoll ?? false)
  const [isProtectedEvent, setIsProtectedEvent] = useState(initialDraft?.isProtectedEvent ?? false)
  const [additionalRelayUrls, setAdditionalRelayUrls] = useState<string[]>(
    initialDraft?.additionalRelayUrls ?? []
  )
  const postingPubkey = getPostAccountPreviewPubkey(postAsAccount ?? account)
  const nipCdKind = getNipCdPostKind(initialParentStuff, storage.getUseNip22Replies())
  const replyExecutor = parentEvent ? getEventAuthorPubkey(parentEvent) : undefined
  const nipCdContext = useMemo<TNipCdEditorContext | undefined>(
    () =>
      isPoll || highlightedText || isProtectedEvent
        ? undefined
        : { kind: nipCdKind, author: postingPubkey, replyExecutor },
    [highlightedText, isPoll, isProtectedEvent, nipCdKind, postingPubkey, replyExecutor]
  )

  const [relayTargetItems, setRelayTargetItems] = useState<TPostTargetItem[]>(
    initialDraft?.postTargetItems ?? []
  )
  const [pollCreateData, setPollCreateData] = useState<TPollCreateData>(
    initialDraft?.pollCreateData ?? {
      isMultipleChoice: false,
      options: ['', ''],
      endsAt: undefined,
      relays: []
    }
  )
  const [minPow, setMinPow] = useState(initialDraft?.minPow ?? storage.getDefaultMinPow() ?? 0)
  const userDismissedProtected = useRef(false)
  const handleProtectedSuggestionChange = useCallback((suggested: boolean) => {
    if (suggested && !userDismissedProtected.current) {
      setIsProtectedEvent(true)
    }
  }, [])
  const handleProtectedToggle = useCallback((checked: boolean) => {
    if (!checked) {
      userDismissedProtected.current = true
    }
    setIsProtectedEvent(checked)
  }, [])

  const hasText = !!text.trim() || !!highlightedText
  const hasContent = hasText || (isPoll && pollCreateData.options.some((o) => o.trim()))

  // Qualified commands rely on Jumble's normal mention routing. Do not send
  // before those tags have been resolved for this specific editor content.
  const waitingForCommandMention =
    !!nipCdContext && !!getNipCdExecutor(text) && mentionsResolvedFor !== text
  const canPost = useMemo(() => {
    return (
      !!pubkey &&
      hasText &&
      !uploadProgresses.length &&
      !waitingForCommandMention &&
      (!isPoll || pollCreateData.options.filter((option) => !!option.trim()).length >= 2) &&
      (!isProtectedEvent || additionalRelayUrls.length > 0)
    )
  }, [
    pubkey,
    hasText,
    uploadProgresses,
    waitingForCommandMention,
    isPoll,
    pollCreateData,
    isProtectedEvent,
    additionalRelayUrls
  ])

  const buildUnsignedDraft = useCallback((): TPostDraftUnsigned | undefined => {
    if (!pubkey) return undefined
    const tiptapJson = (textareaRef.current?.getJSON() as unknown) ?? null
    const parentEventObj = parentEvent
    const parentCoord = typeof initialParentStuff === 'string' ? initialParentStuff : undefined
    return {
      id: draftIdRef.current,
      pubkey,
      status: 'draft',
      createdAt: draftCreatedAtRef.current,
      updatedAt: Date.now(),
      tiptapJson,
      text,
      mentions,
      isNsfw,
      isPoll,
      pollCreateData,
      addClientTag,
      isAnonymous: isEphemeralPostAccount(postAsAccount),
      isProtectedEvent,
      additionalRelayUrls,
      postTargetItems: relayTargetItems,
      minPow,
      parentEvent: parentEventObj,
      parentEventCoordinate: parentCoord,
      defaultContent: defaultContent || undefined,
      highlightedText,
      openFrom,
      imetaTags: collectImetaTagsForUrls(text),
      customEmojis: collectCustomEmojisInText(text)
    }
  }, [
    pubkey,
    text,
    mentions,
    isNsfw,
    isPoll,
    pollCreateData,
    addClientTag,
    postAsAccount,
    isProtectedEvent,
    additionalRelayUrls,
    relayTargetItems,
    minPow,
    parentEvent,
    initialParentStuff,
    defaultContent,
    highlightedText,
    openFrom
  ])

  const saveDraft = useCallback(
    async (includePreview = true): Promise<TPostDraftUnsigned | undefined> => {
      if (!pubkey) return undefined
      if (!hasContent) {
        // Editing an existing draft and clearing all its content means discard it,
        // otherwise the now-emptied draft would keep its stale previous content.
        if (hasPersistedRef.current) {
          await postDraftService.delete(draftIdRef.current)
          hasPersistedRef.current = false
        }
        return undefined
      }
      const record = buildUnsignedDraft()
      if (!record) return undefined
      if (includePreview) {
        try {
          const draftEvent = await createDraftEvent({
            parentStuff: initialParentStuff,
            highlightedText,
            text,
            mentions,
            isPoll,
            pollCreateData,
            pubkey,
            addClientTag,
            isProtectedEvent,
            isNsfw
          })
          record.previewEvent = {
            ...draftEvent,
            id: record.id,
            pubkey,
            sig: ''
          } as Event
        } catch {
          // best-effort preview; fall back to plain text rendering in the list
        }
      }
      const saved = await postDraftService.saveDraft(record)
      hasPersistedRef.current = true
      return saved
    },
    [
      pubkey,
      hasContent,
      buildUnsignedDraft,
      initialParentStuff,
      highlightedText,
      text,
      mentions,
      isPoll,
      pollCreateData,
      addClientTag,
      isProtectedEvent,
      isNsfw
    ]
  )

  const isDirty = useCallback(() => {
    if (!hasContent) return false
    if (!initialDraft) return true
    // Compare against initial — cheap heuristic on text + settings
    return (
      text !== initialDraft.text ||
      isNsfw !== initialDraft.isNsfw ||
      isPoll !== initialDraft.isPoll ||
      addClientTag !== initialDraft.addClientTag ||
      isEphemeralPostAccount(postAsAccount) !== initialIsAnonymous ||
      isProtectedEvent !== initialDraft.isProtectedEvent ||
      minPow !== initialDraft.minPow ||
      JSON.stringify(mentions) !== JSON.stringify(initialDraft.mentions) ||
      JSON.stringify(pollCreateData) !== JSON.stringify(initialDraft.pollCreateData) ||
      JSON.stringify(additionalRelayUrls) !== JSON.stringify(initialDraft.additionalRelayUrls) ||
      JSON.stringify(relayTargetItems) !== JSON.stringify(initialDraft.postTargetItems ?? [])
    )
  }, [
    hasContent,
    initialDraft,
    text,
    isNsfw,
    isPoll,
    addClientTag,
    postAsAccount,
    initialIsAnonymous,
    isProtectedEvent,
    minPow,
    mentions,
    pollCreateData,
    additionalRelayUrls,
    relayTargetItems
  ])

  useImperativeHandle(
    ref,
    () => ({ isDirty, saveDraft, hasPersistedDraft: () => hasPersistedRef.current }),
    [isDirty, saveDraft]
  )

  const postingRef = useRef(false)

  const post = async (e?: React.MouseEvent) => {
    e?.stopPropagation()
    checkLogin(async () => {
      const targetAccount = postAsAccount ?? account
      if (!canPost || !pubkey || !targetAccount || !isPostAccountSignable(targetAccount)) return
      if (postingRef.current) return
      postingRef.current = true
      try {
        // Persist the content as a draft immediately, before the fallible relay
        // lookup and signing run, so an interrupted or failed send never loses it.
        const saved = await saveDraft(false)
        if (!saved) return

        void postDraftService.send(saved.id, async () => {
          const resolvedAccount = await resolvePostAccount(targetAccount, getSignerForAccount)
          if (!resolvedAccount) {
            throw new Error(t('Failed to get the signer for the selected account'))
          }
          const { signer, pubkey: targetPubkey } = resolvedAccount

          const draftEvent = await createDraftEvent({
            parentStuff: initialParentStuff,
            highlightedText,
            text,
            mentions,
            isPoll,
            pollCreateData,
            pubkey: targetPubkey,
            addClientTag,
            isProtectedEvent,
            isNsfw
          })

          const _additionalRelayUrls = [...additionalRelayUrls]
          if (initialParentStuff && typeof initialParentStuff === 'string') {
            _additionalRelayUrls.push(...getDefaultRelayUrls())
          }

          const publishOptions = {
            specifiedRelayUrls: isProtectedEvent ? additionalRelayUrls : undefined,
            additionalRelayUrls: isPoll ? pollCreateData.relays : _additionalRelayUrls,
            minPow,
            skipAuthorRelayLookup: resolvedAccount.skipAuthorRelayLookup
          }

          return {
            id: saved.id,
            pubkey: targetPubkey,
            ownerPubkey: resolvedAccount.ownerPubkey,
            createdAt: saved.createdAt,
            signer,
            draftEvent,
            minPow,
            publishOptions,
            parentEvent,
            parentEventCoordinate:
              typeof initialParentStuff === 'string' ? initialParentStuff : undefined,
            highlightedText
          }
        })
        close()
      } catch (error) {
        const errors = formatError(error)
        errors.forEach((err) => {
          toast.error(`${t('Failed to post')}: ${err}`, { duration: 10_000 })
        })
      } finally {
        postingRef.current = false
      }
    })
  }

  const handlePollToggle = () => {
    if (initialParentStuff) return
    setIsPoll((prev) => !prev)
  }

  const handleUploadStart = (file: File, cancel: () => void) => {
    setUploadProgresses((prev) => [...prev, { file, progress: 0, cancel }])
  }

  const handleUploadProgress = (file: File, progress: number) => {
    setUploadProgresses((prev) =>
      prev.map((item) => (item.file === file ? { ...item, progress } : item))
    )
  }

  const handleUploadEnd = (file: File) => {
    setUploadProgresses((prev) => prev.filter((item) => item.file !== file))
  }

  // Keep mentions in sync with initialDraft load
  useEffect(() => {
    if (initialDraft) {
      setMentions(initialDraft.mentions ?? [])
    }
  }, [initialDraft])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:pb-2">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain *:shrink-0">
        {parentEvent && (
          <>
            <ParentEventPreview
              parentEvent={parentEvent}
              highlightedText={highlightedText}
              onClick={onParentClick ? () => onParentClick(parentEvent) : undefined}
            />
            <div className="bg-border h-px" />
          </>
        )}

        <PostTextarea
          ref={textareaRef}
          text={text}
          setText={setText}
          initialContent={initialContent}
          onSubmit={() => post()}
          onUploadStart={handleUploadStart}
          onUploadProgress={handleUploadProgress}
          onUploadEnd={handleUploadEnd}
          postAsAccount={postAsAccount}
          onPostAsAccountChange={setPostAsAccount}
          allowAnonymous={!!initialParentStuff && !highlightedText}
          previewPubkey={postingPubkey}
          nipCdContext={nipCdContext}
          placeholder={
            highlightedText ? t('Write your thoughts about this highlight...') : undefined
          }
          topRightActions={
            <div className="flex items-center gap-1">
              <DraftsButton onClick={() => onOpenDrafts?.()} />
              <Button
                type="submit"
                size="sm"
                disabled={!canPost}
                // Don't let the press blur the editor: on mobile that dismisses the
                // virtual keyboard and shifts the layout, so the first tap is eaten
                // and the user has to tap "send" twice. Keeping focus fires post() now.
                onMouseDown={(e) => e.preventDefault()}
                onClick={post}
                className="px-4 text-sm font-semibold shadow-sm"
              >
                {initialParentStuff
                  ? highlightedText
                    ? t('Publish Highlight')
                    : t('Reply')
                  : t('Post')}
              </Button>
            </div>
          }
        />

        {isPoll && (
          <div className="px-5 pb-3 sm:px-6">
            <PollEditor
              pollCreateData={pollCreateData}
              setPollCreateData={setPollCreateData}
              setIsPoll={setIsPoll}
            />
          </div>
        )}

        {uploadProgresses.length > 0 && (
          <div className="space-y-2 px-5.5 py-2 sm:px-7">
            {uploadProgresses.map(({ file, progress, cancel }, index) => (
              <div key={`${file.name}-${index}`} className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-muted-foreground mb-1 truncate text-xs">
                    {file.name ?? t('Uploading...')}
                  </div>
                  <div className="bg-muted h-0.5 w-full overflow-hidden rounded-full">
                    <div
                      className="bg-primary h-full transition-[width] duration-200 ease-out"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    cancel?.()
                    handleUploadEnd(file)
                  }}
                  className="text-muted-foreground hover:text-foreground"
                  title={t('Cancel')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {showMoreOptions && (
          <>
            <div className="bg-border h-px" />
            <div className="p-5 sm:p-6">
              <PostOptions
                posting={false}
                show={showMoreOptions}
                addClientTag={addClientTag}
                setAddClientTag={setAddClientTag}
                isNsfw={isNsfw}
                setIsNsfw={setIsNsfw}
                minPow={minPow}
                setMinPow={setMinPow}
              />
            </div>
          </>
        )}
      </div>

      {!isPoll && (
        <div className="flex shrink-0 items-center gap-2 px-3 py-2 sm:px-4">
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              className={
                isProtectedEvent
                  ? 'h-9 gap-1.5 bg-emerald-500/15 px-2.5 text-sm font-normal text-emerald-600 hover:bg-emerald-500/20 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-400'
                  : 'text-muted-foreground hover:text-foreground h-9 gap-1.5 px-2.5 text-sm font-normal'
              }
              onClick={() => handleProtectedToggle(!isProtectedEvent)}
            >
              <Lock className="size-4 shrink-0" />
              <span>{t('Protected')}</span>
            </Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-foreground size-7"
                  title={t('Protected event hint')}
                >
                  <CircleHelp className="size-4!" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="text-sm">{t('Protected event hint')}</PopoverContent>
            </Popover>
          </div>
          <div className="flex min-w-0 flex-1 justify-end">
            <PostRelaySelector
              onProtectedSuggestionChange={handleProtectedSuggestionChange}
              setAdditionalRelayUrls={setAdditionalRelayUrls}
              parentEvent={parentEvent}
              openFrom={openFrom}
              initialItems={initialDraft?.postTargetItems}
              onItemsChange={setRelayTargetItems}
            />
          </div>
        </div>
      )}

      <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-2 sm:px-4">
        <div className="flex items-center gap-0.5">
          <Uploader
            onUploadSuccess={({ url }) => {
              textareaRef.current?.appendText(url, true)
            }}
            onUploadStart={handleUploadStart}
            onUploadEnd={handleUploadEnd}
            onProgress={handleUploadProgress}
            accept="image/*,video/*,audio/*"
          >
            <Button variant="ghost" size="icon" title={t('Upload')}>
              <ImageUp />
            </Button>
          </Uploader>
          <ExpressionPickerDialog
            enableGif
            onEmojiClick={(emoji) => {
              if (!emoji) return
              textareaRef.current?.insertEmoji(emoji)
            }}
            onGifClick={(gif) => {
              if (!gif) return
              if (gif.width > 0 && gif.height > 0) {
                mediaUpload.registerImetaTag(gif.url, [
                  'imeta',
                  `url ${gif.url}`,
                  `dim ${gif.width}x${gif.height}`
                ])
              }
              textareaRef.current?.appendText(gif.url, true)
            }}
          >
            <Button variant="ghost" size="icon" title={t('Emoji')}>
              <Smile />
            </Button>
          </ExpressionPickerDialog>
          {!initialParentStuff && !highlightedText && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title={t('Long-form article')}
              aria-label={t('Long-form article')}
              onClick={() => onOpenArticle?.()}
            >
              <FilePenLine />
            </Button>
          )}
          {!initialParentStuff && (
            <Button
              variant="ghost"
              size="icon"
              title={t('Create Poll')}
              className={isPoll ? 'bg-muted text-foreground' : ''}
              onClick={handlePollToggle}
            >
              <ListTodo />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            title={t('Post settings')}
            className={showMoreOptions ? 'bg-muted text-foreground' : ''}
            onClick={() => setShowMoreOptions((pre) => !pre)}
          >
            <Settings />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Mentions
            content={text}
            parentEvent={parentEvent}
            mentions={mentions}
            setMentions={setMentions}
            onLoadingChange={(loading) => setMentionsResolvedFor(loading ? null : text)}
          />
          <div className="hidden items-center gap-2 sm:flex">
            <Button
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              onClick={(e) => {
                e.stopPropagation()
                ;(requestClose ?? close)()
              }}
            >
              {t('Cancel')}
            </Button>
            <Button
              type="submit"
              disabled={!canPost}
              onClick={post}
              className="px-5 font-semibold shadow-sm"
            >
              {initialParentStuff
                ? highlightedText
                  ? t('Publish Highlight')
                  : t('Reply')
                : t('Post')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
})

export default PostContent

async function createDraftEvent({
  parentStuff,
  text,
  mentions,
  isPoll,
  pollCreateData,
  pubkey,
  addClientTag,
  isProtectedEvent,
  isNsfw,
  highlightedText
}: {
  parentStuff: Event | string | undefined
  text: string
  mentions: string[]
  isPoll: boolean
  pollCreateData: TPollCreateData
  pubkey: string
  addClientTag: boolean
  isProtectedEvent: boolean
  isNsfw: boolean
  highlightedText?: string
}) {
  const parentEvent = typeof parentStuff === 'string' ? undefined : parentStuff

  if (highlightedText && parentEvent) {
    return createHighlightDraftEvent(highlightedText, text, parentEvent, mentions, {
      addClientTag,
      protectedEvent: isProtectedEvent,
      isNsfw
    })
  }

  if (parentStuff) {
    return await createReplyDraftEvent(text, parentStuff, mentions, {
      useNip22Replies: storage.getUseNip22Replies(),
      addClientTag,
      protectedEvent: isProtectedEvent,
      isNsfw
    })
  }

  if (isPoll) {
    return await createPollDraftEvent(pubkey, text, mentions, pollCreateData, {
      addClientTag,
      isNsfw
    })
  }

  return await createShortTextNoteDraftEvent(text, mentions, {
    addClientTag,
    protectedEvent: isProtectedEvent,
    isNsfw
  })
}
