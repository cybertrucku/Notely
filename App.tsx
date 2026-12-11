import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  StyleSheet, Text, View, TextInput, TouchableOpacity, Image,
  FlatList, Modal, StatusBar, ScrollView,
  Alert, Platform, KeyboardAvoidingView, Dimensions, Switch,
  Share, BackHandler, AppState, Animated, Keyboard, ActivityIndicator,
  UIManager, LayoutAnimation,
} from 'react-native';
import {
  GestureHandlerRootView,
  GestureDetector,
  FlatList as RNGHFlatList,
  usePanGesture,
} from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import * as SplashScreen from 'expo-splash-screen';
import { SecurityService } from './src/services/security';
import { scheduleNoteReminder, cancelNoteReminder } from './src/utils/notifications';
import { PinPadModal } from './src/components/security/PinPadModal';
import { AppLockScreen } from './src/components/security/AppLockScreen';
import { htmlToPlainText, extractTodosFromHtml } from './src/utils/richText';
import { DARK, LIGHT } from './src/theme/colors';
import { L10N } from './src/i18n/translations';
import { Note, Task, NOTE_ACCENTS, NoteAccentKey, db, setupDB, parseTags } from './src/db/database';
import {
  todayISO, tomorrowISO, timeNow, nowFormatted, isoDate,
  parseNoteTimestamp, formatEvernoteDate,
} from './src/utils/dateUtils';
import { stripMediaMarkers, cleanupOrphanNoteMedia } from './src/utils/mediaUtils';
import { ToastNotification } from './src/components/common/ToastNotification';
import { NoteEditorModal } from './src/components/editor/NoteEditorModal';
import {
  STATUSBAR_TOP, CARD_GRID_GAP, HV_FONT, S,
} from './src/theme/appStyles';
import {
  IconDoc, IconTask, IconCalendar, IconFolder, IconBook, IconChat,
  IconLock, IconUnlock, IconSearch, IconStar, IconChevron, IconFilterLines,
  IconDotsHorizontal, IconCheckList, IconGridView, IconListView,
  IconNotebook, IconNoteAdd, IconChevronLeft, IconChevronRight, IconBell, IconEmptyNotes, IconClose,
  IconAudioWave, IconShare, IconDuplicate, IconTrash, IconSortArrows, IconCheckSquare,
} from './src/components/icons/Icons';
import { hapticLight, hapticMedium, hapticSelection } from './src/utils/haptics';
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';

try {
  SplashScreen.preventAutoHideAsync().catch(() => {});
} catch (_) {}

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  try {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  } catch (_) {}
}

const animateLayout = () => {
  try {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  } catch (_) {}
};

export default function App() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    PlusJakartaSans: PlusJakartaSans_500Medium,
  });

  useEffect(() => {
    if (fontsLoaded) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded]);

  // Theme & Settings with Persistent Storage
  const LANG_PREF_KEY = 'notely_pref_lang';
  const THEME_PREF_KEY = 'notely_pref_theme';
  const VIEW_GRID_PREF_KEY = 'notely_pref_view_grid';
  const SORT_BY_PREF_KEY = 'notely_pref_sort_by';

  const [theme,       setTheme]       = useState<'dark'|'light'>('dark');
  const [lang,        setLang]        = useState<'uz'|'en'>('uz');

  // Load persistent user preferences on app startup
  useEffect(() => {
    (async () => {
      try {
        const savedLang = await SecureStore.getItemAsync(LANG_PREF_KEY);
        if (savedLang === 'uz' || savedLang === 'en') {
          setLang(savedLang);
        }
        const savedTheme = await SecureStore.getItemAsync(THEME_PREF_KEY);
        if (savedTheme === 'dark' || savedTheme === 'light') {
          setTheme(savedTheme);
        }
        const savedGrid = await SecureStore.getItemAsync(VIEW_GRID_PREF_KEY);
        if (savedGrid === '0' || savedGrid === '1') {
          setIsGrid(savedGrid === '1');
        }
        const savedSort = await SecureStore.getItemAsync(SORT_BY_PREF_KEY);
        if (savedSort === 'updated' || savedSort === 'created' || savedSort === 'alpha') {
          setSortBy(savedSort);
        }
      } catch (err) {
        console.warn('Failed to load user preferences:', err);
      }
    })();
  }, []);

  const changeLang = useCallback(async (newLang: 'uz' | 'en') => {
    setLang(newLang);
    try {
      await SecureStore.setItemAsync(LANG_PREF_KEY, newLang);
    } catch (err) {
      console.warn('Failed to persist lang:', err);
    }
  }, []);

  const changeTheme = useCallback(async (newTheme: 'dark' | 'light') => {
    setTheme(newTheme);
    try {
      await SecureStore.setItemAsync(THEME_PREF_KEY, newTheme);
    } catch (err) {
      console.warn('Failed to persist theme:', err);
    }
  }, []);
  const [sideOpen,    setSideOpen]    = useState(false);
  const [settOpen,    setSettOpen]    = useState(false);
  const [trashOpen,   setTrashOpen]   = useState(false);
  const [tagsExpanded,setTagsExpanded]= useState(false);

  // Animated Sidebar Controller (Hardware accelerated 60/120fps)
  const sideAnim = useRef(new Animated.Value(0)).current;
  const [sideMounted, setSideMounted] = useState(false);

  // Evernote-style auto-hide floating dock & FAB on scroll down
  const bottomBarAnim = useRef(new Animated.Value(0)).current; // 0 = visible, 1 = hidden
  const isDockHidden = useRef(false);
  const lastScrollY = useRef(0);

  // Pull-to-refresh (native UI-thread RNGH pan + rubber-band list translation + calm 300ms spinner)
  const PULL_MAX = 96;
  const PULL_THRESHOLD = 52;
  const PULL_HOLD_HEIGHT = 46;
  const pullAnim = useRef(new Animated.Value(0)).current;
  const scrollOffsetRef = useRef(0);
  const lastPullVal = useRef(0);
  const pullCrossedRef = useRef(false);
  const isRefreshingRef = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isListAtTop, setIsListAtTop] = useState(true);
  const isListAtTopRef = useRef(true);
  const refreshTimerRef = useRef<any>(null);
  const triggerPullRefreshRef = useRef<() => void>(() => {});

  const pullPan = usePanGesture({
    enabled: isListAtTop && !isRefreshing,
    disableReanimated: true,
    runOnJS: true,
    cancelsTouchesInView: true,
    activeOffsetY: 6,
    failOffsetY: -4,
    failOffsetX: [-14, 14],
    onUpdate: (e) => {
      if (isRefreshingRef.current || scrollOffsetRef.current > 2) return;
      const dy = Math.max(0, e.translationY - 6);
      const resisted = Math.min(PULL_MAX, PULL_MAX * (1 - Math.exp(-dy / 115)));
      lastPullVal.current = resisted;
      if (resisted >= PULL_THRESHOLD && !pullCrossedRef.current) {
        pullCrossedRef.current = true;
        hapticSelection();
      } else if (resisted < PULL_THRESHOLD) {
        pullCrossedRef.current = false;
      }
      pullAnim.setValue(resisted);
    },
    onFinalize: () => {
      if (isRefreshingRef.current) return;
      pullCrossedRef.current = false;
      if (lastPullVal.current >= PULL_THRESHOLD) {
        triggerPullRefreshRef.current();
      } else {
        lastPullVal.current = 0;
        Animated.spring(pullAnim, {
          toValue: 0,
          tension: 115,
          friction: 13,
          useNativeDriver: true,
        }).start();
      }
    },
  });

  const handleListScroll = useCallback((e: any) => {
    const currentY = e.nativeEvent?.contentOffset?.y ?? 0;
    scrollOffsetRef.current = currentY;
    const atTop = currentY <= 2;
    if (atTop !== isListAtTopRef.current) {
      isListAtTopRef.current = atTop;
      setIsListAtTop(atTop);
    }
    const diff = currentY - lastScrollY.current;

    if (currentY <= 15) {
      // Near top of list: always show
      if (isDockHidden.current) {
        isDockHidden.current = false;
        Animated.timing(bottomBarAnim, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }).start();
      }
    } else if (diff > 8 && currentY > 30) {
      // Scrolling DOWN -> Hide floating dock & FAB smoothly
      if (!isDockHidden.current) {
        isDockHidden.current = true;
        Animated.timing(bottomBarAnim, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }).start();
      }
    } else if (diff < -6) {
      // Scrolling UP -> Reveal floating dock & FAB smoothly
      if (isDockHidden.current) {
        isDockHidden.current = false;
        Animated.timing(bottomBarAnim, {
          toValue: 0,
          duration: 200,
          useNativeDriver: true,
        }).start();
      }
    }

    lastScrollY.current = currentY;
  }, [bottomBarAnim]);

  const selectTab = useCallback((newTab: any) => {
    hapticSelection();
    if (isDockHidden.current) {
      isDockHidden.current = false;
      Animated.timing(bottomBarAnim, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }).start();
    }
    setTab(newTab);
  }, [bottomBarAnim]);

  const dockTranslateY = bottomBarAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 100],
  });
  const dockOpacity = bottomBarAnim.interpolate({
    inputRange: [0, 0.6, 1],
    outputRange: [1, 0.25, 0],
  });

  const openSidebar = useCallback(() => {
    setSideMounted(true);
    setSideOpen(true);
    Animated.timing(sideAnim, {
      toValue: 1,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [sideAnim]);

  const closeSidebar = useCallback(() => {
    Animated.timing(sideAnim, {
      toValue: 0,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      setSideOpen(false);
      setSideMounted(false);
    });
  }, [sideAnim]);

  const closeSettings = useCallback(() => {
    setSettOpen(false);
    openSidebar();
  }, [openSidebar]);

  const closeTrash = useCallback(() => {
    setTrashOpen(false);
    openSidebar();
  }, [openSidebar]);

  const C  = theme === 'dark' ? DARK : LIGHT;
  const TX = L10N[lang];

  // Tab
  const [tab, setTab] = useState<'notes'|'tasks'|'folders'>('notes');

  // Notes state
  const [notes,           setNotes]           = useState<Note[]>([]);
  const [trashNotes,      setTrashNotes]      = useState<Note[]>([]);
  const [query,           setQuery]           = useState('');
  const [showSearchInHeader, setShowSearchInHeader] = useState(false);
  const [activeNote,      setActiveNote]      = useState<Partial<Note> | null>(null);
  const [isEditorOpen,    setIsEditorOpen]    = useState(false);
  const [noteSelectMode,  setNoteSelectMode]  = useState(false);
  const [selNoteIds,      setSelNoteIds]      = useState<number[]>([]);

  // Tasks state
  const [tasks,           setTasks]           = useState<Task[]>([]);
  const [taskInput,       setTaskInput]       = useState('');
  const [taskSelectMode,  setTaskSelectMode]  = useState(false);
  const [selTaskIds,      setSelTaskIds]      = useState<number[]>([]);

  // Folders & Tags state
  const [customTags,      setCustomTags]      = useState<string[]>([]);
  const [newFolderModal,  setNewFolderModal]  = useState(false);
  const [newFolderName,   setNewFolderName]   = useState('');
  const [bulkTagModal,    setBulkTagModal]    = useState(false);
  const [bulkTagInput,    setBulkTagInput]    = useState('');
  const [moreMenuOpen,    setMoreMenuOpen]    = useState(false);
  const [sortMenuOpen,    setSortMenuOpen]    = useState(false);
  const [cardMenuNote,    setCardMenuNote]    = useState<Note | null>(null);
  const [infoModal,       setInfoModal]       = useState<'support' | 'privacy' | null>(null);
  const infoFromSettingsRef = useRef(false);

  // Calendar state
  const TODAY = todayISO();
  const [selDate,         setSelDate]         = useState(TODAY);
  const [calYear,         setCalYear]         = useState(new Date().getFullYear());
  const [calMon,          setCalMon]          = useState(new Date().getMonth());
  const [calSelectMode,   setCalSelectMode]   = useState(false);
  const [selCalTaskIds,   setSelCalTaskIds]   = useState<number[]>([]);
  const [datePickerOpen,  setDatePickerOpen]  = useState(false);

  // Step 1: View Mode, Sorting, & Task Filters
  const [isGrid,          setIsGrid]          = useState(true);
  const [sortBy,          setSortBy]          = useState<'updated'|'created'|'alpha'>('updated');
  const [taskFilter,      setTaskFilter]      = useState<'all'|'active'|'done'>('all');

  // Step 2: Toast notification state
  const [toastMsg,        setToastMsg]        = useState('');
  const [toastVis,        setToastVis]        = useState(false);
  const toastTimer = useRef<any>(null);

  // Step 3: Tag filters & Smart Organization
  const [selectedTag,     setSelectedTag]     = useState<string>('ALL');

  // Security & App Lock State
  const [isAppLocked,         setIsAppLocked]         = useState(false);
  const [appLockEnabled,     setAppLockEnabled]     = useState(false);
  const [biometricsEnabled,  setBiometricsEnabled]  = useState(false);
  const [hasBioHardware,     setHasBioHardware]     = useState(false);
  const [pinModalMode,          setPinModalMode]          = useState<'setup' | 'change' | 'verify' | null>(null);
  const [pendingUnlockNote,     setPendingUnlockNote]     = useState<Note | null>(null);
  const [pendingToggleLockNote, setPendingToggleLockNote] = useState<Note | null>(null);
  const [pendingLockAfterPinSetup, setPendingLockAfterPinSetup] = useState<Note | null>(null);
  const appLockEnabledRef = useRef(false);

  // ── Android Hardware Back Button ──────────────────────────────────────────
  useEffect(() => {
    const onBackPress = () => {
      if (pinModalMode !== null) {
        setPinModalMode(null);
        setPendingUnlockNote(null);
        setPendingToggleLockNote(null);
        return true;
      }
      if (cardMenuNote) {
        setCardMenuNote(null);
        return true;
      }
      if (infoModal) {
        setInfoModal(null);
        if (infoFromSettingsRef.current) {
          infoFromSettingsRef.current = false;
          setSettOpen(true);
        }
        return true;
      }
      if (sortMenuOpen) {
        setSortMenuOpen(false);
        return true;
      }
      if (moreMenuOpen) {
        setMoreMenuOpen(false);
        return true;
      }
      if (bulkTagModal) {
        setBulkTagModal(false);
        return true;
      }
      if (newFolderModal) {
        setNewFolderModal(false);
        return true;
      }
      if (datePickerOpen) {
        setDatePickerOpen(false);
        return true;
      }
      if (isEditorOpen) {
        setIsEditorOpen(false);
        return true;
      }
      if (settOpen) {
        closeSettings();
        return true;
      }
      if (trashOpen) {
        closeTrash();
        return true;
      }
      if (sideOpen) {
        if (tagsExpanded) {
          setTagsExpanded(false);
          return true;
        }
        closeSidebar();
        return true;
      }
      if (noteSelectMode) { setNoteSelectMode(false); setSelNoteIds([]); return true; }
      if (taskSelectMode) { setTaskSelectMode(false); setSelTaskIds([]); return true; }
      if (calSelectMode) { setCalSelectMode(false); setSelCalTaskIds([]); return true; }
      if (showSearchInHeader || query.trim().length > 0) {
        setShowSearchInHeader(false);
        setQuery('');
        return true;
      }
      if (tab !== 'notes') { setTab('notes'); return true; }
      return false;
    };

    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [
    isEditorOpen, settOpen, trashOpen, datePickerOpen, sideOpen, tagsExpanded,
    noteSelectMode, taskSelectMode, calSelectMode, query, showSearchInHeader, tab, pinModalMode, newFolderModal,
    bulkTagModal, moreMenuOpen, sortMenuOpen, cardMenuNote, infoModal,
    closeSettings, closeTrash, closeSidebar
  ]);

  // Load Security Settings on startup
  useEffect(() => {
    (async () => {
      try {
        const settings = await SecurityService.getSettings();
        setAppLockEnabled(settings.appLockEnabled);
        setBiometricsEnabled(settings.biometricsEnabled);
        appLockEnabledRef.current = settings.appLockEnabled;
        if (settings.appLockEnabled && settings.hasPin) {
          setIsAppLocked(true);
        }
        const bio = await SecurityService.checkBiometricsSupport();
        setHasBioHardware(bio.hasHardware && bio.isEnrolled);
      } catch (err) {
        console.warn('Security init error:', err);
      }
    })();
  }, []);

  // Privacy screen & Auto-lock on app backgrounding
  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState.match(/inactive|background/) && appLockEnabledRef.current) {
        setIsAppLocked(true);
      }
    });
    return () => sub.remove();
  }, []);

  const promptUnlockNote = useCallback(async (n: Note) => {
    if (biometricsEnabled && hasBioHardware) {
      const ok = await SecurityService.authenticateWithBiometrics(TX.noteLocked, lang);
      if (ok) {
        setActiveNote(n);
        setIsEditorOpen(true);
        return;
      }
    }
    setPendingUnlockNote(n);
    setPinModalMode('verify');
  }, [biometricsEnabled, hasBioHardware, TX, lang]);

  // Reset tags dropdown whenever sidebar closes
  useEffect(() => {
    if (!sideOpen) {
      setTagsExpanded(false);
    }
  }, [sideOpen]);

  const showToast = useCallback((msg: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToastMsg(msg);
    setToastVis(true);
    toastTimer.current = setTimeout(() => {
      setToastVis(false);
    }, 2200);
  }, []);

  useEffect(() => {
    try { setupDB(); } catch (e) { Alert.alert('DB error', String(e)); }
    loadNotes();
    loadTasks();
    loadCustomTags();
  }, []);

  // ── Database Operations ───────────────────────────────────────────────────

  const loadNotes = useCallback(() => {
    try {
      setNotes(db.getAllSync<Note>('SELECT * FROM notes WHERE is_deleted = 0 ORDER BY is_pinned DESC, id DESC'));
      setTrashNotes(db.getAllSync<Note>('SELECT * FROM notes WHERE is_deleted = 1 ORDER BY id DESC'));
    } catch (e) { console.error(e); }
  }, []);

  const loadTasks = useCallback(() => {
    try {
      setTasks(db.getAllSync<Task>('SELECT * FROM tasks ORDER BY is_done ASC, id DESC'));
    } catch (e) { console.error(e); }
  }, []);

  const loadCustomTags = useCallback(() => {
    try {
      const rows = db.getAllSync<{ name: string }>('SELECT name FROM custom_tags ORDER BY id ASC');
      setCustomTags(rows.map(r => r.name));
    } catch (e) { console.error(e); }
  }, []);

  useEffect(() => {
    triggerPullRefreshRef.current = () => {
      if (isRefreshingRef.current) return;
      isRefreshingRef.current = true;
      setIsRefreshing(true);
      loadNotes();
      loadTasks();
      loadCustomTags();
      Animated.spring(pullAnim, {
        toValue: PULL_HOLD_HEIGHT,
        tension: 120,
        friction: 14,
        useNativeDriver: true,
      }).start();
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        isRefreshingRef.current = false;
        setIsRefreshing(false);
        lastPullVal.current = 0;
        Animated.spring(pullAnim, {
          toValue: 0,
          tension: 95,
          friction: 13,
          useNativeDriver: true,
        }).start();
      }, 300);
    };
  }, [loadNotes, loadTasks, loadCustomTags, pullAnim]);

  useEffect(() => {
    scrollOffsetRef.current = 0;
    isListAtTopRef.current = true;
    setIsListAtTop(true);
  }, [selectedTag, tab]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, []);

  const handleAddFolder = useCallback(() => {
    const trimmed = newFolderName.trim().replace(/^#/, '');
    if (!trimmed) return;
    try {
      db.runSync('INSERT OR IGNORE INTO custom_tags (name) VALUES (?)', [trimmed]);
      loadCustomTags();
      showToast(TX.newFolder);
    } catch (e) { console.error(e); }
    setNewFolderName('');
    setNewFolderModal(false);
  }, [newFolderName, loadCustomTags, showToast, TX.newFolder]);

  const deleteCustomTag = useCallback((tagName: string) => {
    Alert.alert(
      lang === 'uz' ? "Papkani o'chirish" : 'Delete folder',
      lang === 'uz'
        ? `"#${tagName}" papkasini o'chirmoqchimisiz? Ichidagi qaydlar saqlanib qoladi.`
        : `Delete folder "#${tagName}"? Notes inside will be kept.`,
      [
        { text: TX.cancel, style: 'cancel' },
        {
          text: TX.delete,
          style: 'destructive',
          onPress: () => {
            try {
              db.runSync('DELETE FROM custom_tags WHERE name=?', [tagName]);
              loadCustomTags();
              if (selectedTag.toLowerCase() === tagName.toLowerCase()) {
                setSelectedTag('ALL');
              }
              showToast(lang === 'uz' ? "Papka o'chirildi" : 'Folder deleted');
            } catch (e) { console.error(e); }
          },
        },
      ]
    );
  }, [lang, TX.cancel, TX.delete, loadCustomTags, selectedTag, showToast]);

  const handleSaveNote = useCallback(({ id, title, content, is_pinned, is_locked, tags, reminder_date, color, closeModal = true }: {
    id?: number; title: string; content: string; is_pinned: number; is_locked?: number; tags?: string; reminder_date?: string; color?: string; closeModal?: boolean;
  }): number | undefined => {
    if (!title && !content) {
      if (closeModal) setIsEditorOpen(false);
      return id;
    }
    const finalTitle = title || TX.untitledNote;
    const finalTags = tags || '';
    const finalRem = reminder_date || '';
    const finalCol = color || 'default';
    const finalLocked = is_locked ? 1 : 0;
    const now = nowFormatted();
    try {
      let savedId = id;
      if (id) {
        db.runSync(
          'UPDATE notes SET title=?,content=?,is_pinned=?,is_locked=?,tags=?,reminder_date=?,color=?,updated_at=? WHERE id=?',
          [finalTitle, content, is_pinned, finalLocked, finalTags, finalRem, finalCol, now, id]
        );
      } else {
        const res = db.runSync(
          'INSERT INTO notes (title,content,is_pinned,is_locked,tags,reminder_date,color,created_at,updated_at,is_deleted) VALUES (?,?,?,?,?,?,?,?,?,0)',
          [finalTitle, content, is_pinned, finalLocked, finalTags, finalRem, finalCol, now, now]
        );
        savedId = res.lastInsertRowId;
      }
      if (savedId) {
        if (finalRem) {
          void scheduleNoteReminder({
            noteId: savedId,
            title: finalLocked ? (lang === 'uz' ? 'Maxfiy qayd' : 'Secret note') : finalTitle,
            dateISO: finalRem,
            lang,
          });
        } else {
          void cancelNoteReminder(savedId);
        }
      }
      if (closeModal) setIsEditorOpen(false);
      loadNotes();
      return savedId;
    } catch (e) {
      if (closeModal) Alert.alert(lang === 'uz' ? 'Xato' : 'Error', String(e));
      return id;
    }
  }, [loadNotes, TX.untitledNote, lang]);

  const duplicateNote = useCallback((data: { title: string; content: string; tags: string; reminder_date: string; color: string }) => {
    const now = nowFormatted();
    try {
      db.runSync(
        'INSERT INTO notes (title,content,tags,reminder_date,color,is_pinned,is_deleted,created_at,updated_at) VALUES (?,?,?,?,?,0,0,?,?)',
        [data.title, data.content, data.tags, data.reminder_date, data.color, now, now]
      );
      setIsEditorOpen(false);
      loadNotes();
      showToast(TX.duplicatedToast);
    } catch (e) { Alert.alert(lang === 'uz' ? 'Xato' : 'Error', String(e)); }
  }, [loadNotes, showToast, TX, lang]);

  const togglePin = useCallback((n: Note) => {
    try {
      const next = n.is_pinned ? 0 : 1;
      hapticSelection();
      animateLayout();
      db.runSync('UPDATE notes SET is_pinned=? WHERE id=?', [next, n.id]);
      loadNotes();
      showToast(next ? (lang === 'uz' ? 'Qadab qo\'yildi' : 'Pinned') : (lang === 'uz' ? 'Qadashdan olindi' : 'Unpinned'));
    } catch (e) { console.error(e); }
  }, [loadNotes, showToast, lang]);

  const toggleNoteLock = useCallback(async (n: Note) => {
    const secSettings = await SecurityService.getSettings();
    const hasPin = secSettings.hasPin;

    if (!n.is_locked) {
      if (!hasPin) {
        Alert.alert(
          lang === 'uz' ? "PIN-kod o'rnatilmagan" : 'PIN required',
          lang === 'uz'
            ? "Qaydni qulflash uchun avval 4 xonali ilova PIN-kodini o'rnating."
            : 'Please set a 4-digit app PIN before locking notes.',
          [
            { text: TX.cancel, style: 'cancel' },
            {
              text: lang === 'uz' ? "PIN o'rnatish" : 'Set PIN',
              onPress: () => {
                setPendingLockAfterPinSetup(n);
                setPinModalMode('setup');
              },
            },
          ]
        );
        return;
      }
      try {
        db.runSync('UPDATE notes SET is_locked=1 WHERE id=?', [n.id]);
        loadNotes();
        showToast(TX.noteLocked || (lang === 'uz' ? 'Maxfiy qilindi' : 'Note locked'));
      } catch (e) { console.error(e); }
      return;
    }

    if (!hasPin) {
      try {
        db.runSync('UPDATE notes SET is_locked=0 WHERE id=?', [n.id]);
        loadNotes();
        showToast(TX.unlockNote || (lang === 'uz' ? 'Qulf ochildi' : 'Unlocked'));
      } catch (e) { console.error(e); }
      return;
    }
    if (biometricsEnabled && hasBioHardware) {
      const ok = await SecurityService.authenticateWithBiometrics(TX.unlockNote || (lang === 'uz' ? 'Qulfni ochish' : 'Unlock Note'), lang);
      if (ok) {
        try {
          db.runSync('UPDATE notes SET is_locked=0 WHERE id=?', [n.id]);
          loadNotes();
          showToast(TX.unlockNote || (lang === 'uz' ? 'Qulf ochildi' : 'Unlocked'));
        } catch (e) { console.error(e); }
        return;
      }
    }
    setPendingToggleLockNote(n);
    setPinModalMode('verify');
  }, [loadNotes, showToast, lang, TX, biometricsEnabled, hasBioHardware]);

  const shareSingleNote = useCallback(async (n: Note) => {
    const body = htmlToPlainText(stripMediaMarkers(n.content || '')).trim();
    const fullText = (n.title ? `${n.title}\n\n` : '') + body;
    if (!fullText.trim()) return;
    try {
      await Share.share({ title: n.title || 'Notely Note', message: fullText });
    } catch (e) { console.error(e); }
  }, []);

  const moveToTrash = useCallback((id: number) => {
    Alert.alert(TX.deleteTitle, TX.deleteMsg, [
      { text: TX.cancel, style: 'cancel' },
      { text: TX.delete, style: 'destructive', onPress: () => {
        try {
          hapticLight();
          animateLayout();
          db.runSync('UPDATE notes SET is_deleted=1, is_pinned=0 WHERE id=?', [id]);
          void cancelNoteReminder(id);
          setIsEditorOpen(false);
          loadNotes();
        } catch (e) { console.error(e); }
      }},
    ]);
  }, [loadNotes, TX]);

  const bulkMoveNotesToTrash = useCallback(() => {
    if (selNoteIds.length === 0) return;
    Alert.alert(TX.deleteSelected, `${selNoteIds.length} ${TX.selected}. ${TX.deleteMsg}`, [
      { text: TX.cancel, style: 'cancel' },
      { text: TX.delete, style: 'destructive', onPress: () => {
        try {
          const ph = selNoteIds.map(() => '?').join(',');
          db.runSync(`UPDATE notes SET is_deleted=1, is_pinned=0 WHERE id IN (${ph})`, selNoteIds);
          selNoteIds.forEach(id => { void cancelNoteReminder(id); });
          setSelNoteIds([]);
          setNoteSelectMode(false);
          loadNotes();
        } catch (e) { console.error(e); }
      }},
    ]);
  }, [selNoteIds, loadNotes, TX]);

  const handleBulkAddTag = useCallback((tagName: string) => {
    const clean = tagName.trim().replace(/^#/, '');
    if (!clean || selNoteIds.length === 0) return;
    try {
      for (const id of selNoteIds) {
        const note = notes.find(n => n.id === id);
        if (note) {
          const currentTags = parseTags(note.tags);
          if (!currentTags.some(t => t.toLowerCase() === clean.toLowerCase())) {
            const nextTags = [...currentTags, clean].join(',');
            db.runSync('UPDATE notes SET tags=? WHERE id=?', [nextTags, id]);
          }
        }
      }
      setBulkTagModal(false);
      setBulkTagInput('');
      setSelNoteIds([]);
      setNoteSelectMode(false);
      loadNotes();
      loadCustomTags();
      showToast(lang === 'uz' ? 'Teg biriktirildi' : 'Tag added');
    } catch (e) {
      console.error(e);
    }
  }, [selNoteIds, notes, loadNotes, loadCustomTags, showToast, lang]);

  const restoreNote = useCallback((id: number) => {
    try {
      hapticLight();
      animateLayout();
      db.runSync('UPDATE notes SET is_deleted=0 WHERE id=?', [id]);
      loadNotes();
    } catch (e) { console.error(e); }
  }, [loadNotes]);

  const permDeleteNote = useCallback((id: number) => {
    Alert.alert(TX.permDelete, TX.permDeleteMsg, [
      { text: TX.cancel, style: 'cancel' },
      { text: TX.delete, style: 'destructive', onPress: () => {
        try {
          const deletedRows = db.getAllSync<{ content: string }>('SELECT content FROM notes WHERE id=?', [id]);
          db.runSync('DELETE FROM notes WHERE id=?', [id]);
          const remainingRows = db.getAllSync<{ content: string }>('SELECT content FROM notes');
          loadNotes();
          void cleanupOrphanNoteMedia(deletedRows, remainingRows);
        } catch (e) { console.error(e); }
      }},
    ]);
  }, [loadNotes, TX]);

  const emptyTrash = useCallback(() => {
    if (trashNotes.length === 0) return;
    Alert.alert(TX.emptyTrash, TX.emptyTrashConfirm, [
      { text: TX.cancel, style: 'cancel' },
      { text: TX.delete, style: 'destructive', onPress: () => {
        try {
          const deletedRows = db.getAllSync<{ content: string }>('SELECT content FROM notes WHERE is_deleted=1');
          db.runSync('DELETE FROM notes WHERE is_deleted=1');
          const remainingRows = db.getAllSync<{ content: string }>('SELECT content FROM notes');
          loadNotes();
          void cleanupOrphanNoteMedia(deletedRows, remainingRows);
        } catch (e) { console.error(e); }
      }},
    ]);
  }, [trashNotes.length, loadNotes, TX]);

  const addTask = useCallback((title: string, date: string, clear: () => void) => {
    if (!title.trim()) return;
    try {
      db.runSync('INSERT INTO tasks (title,date,is_done) VALUES (?,?,0)', [title.trim(), date]);
      clear();
      loadTasks();
    } catch (e) { Alert.alert(lang === 'uz' ? 'Xato' : 'Error', String(e)); }
  }, [loadTasks, lang]);

  const toggleTask = useCallback((id: number, done: number) => {
    try {
      db.runSync('UPDATE tasks SET is_done=? WHERE id=?', [done ? 0 : 1, id]);
      loadTasks();
    } catch (e) { console.error(e); }
  }, [loadTasks]);

  const removeTask = useCallback((id: number) => {
    try {
      db.runSync('DELETE FROM tasks WHERE id=?', [id]);
      loadTasks();
    } catch (e) { console.error(e); }
  }, [loadTasks]);

  const bulkDeleteTasks = useCallback((ids: number[], onDone: () => void) => {
    if (ids.length === 0) return;
    Alert.alert(TX.deleteSelected, `${ids.length} ${TX.selected}. ${TX.deleteTitle}?`, [
      { text: TX.cancel, style: 'cancel' },
      { text: TX.delete, style: 'destructive', onPress: () => {
        try {
          const ph = ids.map(() => '?').join(',');
          db.runSync(`DELETE FROM tasks WHERE id IN (${ph})`, ids);
          onDone();
          loadTasks();
        } catch (e) { console.error(e); }
      }},
    ]);
  }, [loadTasks, TX]);

  const bulkToggleTasks = useCallback((ids: number[], markDone: boolean, onDone: () => void) => {
    if (ids.length === 0) return;
    try {
      const ph = ids.map(() => '?').join(',');
      db.runSync(`UPDATE tasks SET is_done=? WHERE id IN (${ph})`, [markDone ? 1 : 0, ...ids]);
      onDone();
      loadTasks();
    } catch (e) { console.error(e); }
  }, [loadTasks]);

  // ── Step 2: Full Backup & Bulk Export ─────────────────────────────────────

  const exportAllBackupJson = useCallback(async () => {
    try {
      const allActiveNotes = db.getAllSync<Note>('SELECT * FROM notes WHERE is_deleted=0');
      const allTasks = db.getAllSync<Task>('SELECT * FROM tasks');
      const customTagRows = db.getAllSync<{ name: string }>('SELECT name FROM custom_tags ORDER BY id ASC');
      const data = {
        app: 'Notely',
        version: '1.7.0',
        exported_at: new Date().toISOString(),
        notes_count: allActiveNotes.length,
        tasks_count: allTasks.length,
        custom_tags: customTagRows.map(r => r.name),
        notes: allActiveNotes,
        tasks: allTasks,
      };
      const jsonStr = JSON.stringify(data, null, 2);
      const filename = `notely_backup_${todayISO()}.json`;
      const fileUri = `${FileSystem.documentDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(fileUri, jsonStr, { encoding: FileSystem.EncodingType.UTF8 });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, { mimeType: 'application/json', dialogTitle: 'Notely Backup' });
      } else {
        await Share.share({ title: filename, message: jsonStr });
      }
      showToast(TX.backupSuccess);
    } catch (e) {
      Alert.alert(lang === 'uz' ? 'Xato' : 'Error', String(e));
    }
  }, [TX, showToast, lang]);

  const importBackupJson = useCallback(async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/json', '*/*'],
        copyToCacheDirectory: true,
      });

      if (res.canceled || !res.assets || res.assets.length === 0) {
        return;
      }

      const file = res.assets[0];
      const jsonContent = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.UTF8 });
      let data: any;
      try {
        data = JSON.parse(jsonContent);
      } catch {
        Alert.alert(
          lang === 'uz' ? 'Xato' : 'Error',
          lang === 'uz' ? "Fayl formati noto'g'ri (yaroqli JSON emas)" : 'Invalid file format (not valid JSON)'
        );
        return;
      }

      const importedNotes: any[] = Array.isArray(data.notes) ? data.notes : [];
      const importedTasks: any[] = Array.isArray(data.tasks) ? data.tasks : [];
      const importedCustomTags: string[] = Array.isArray(data.custom_tags)
        ? data.custom_tags.filter((t: any): t is string => typeof t === 'string' && t.trim().length > 0)
        : [];

      if (importedNotes.length === 0 && importedTasks.length === 0 && importedCustomTags.length === 0) {
        Alert.alert(
          lang === 'uz' ? "Bo'sh fayl" : 'Empty file',
          lang === 'uz' ? 'Ushbu zaxira faylida qaydlar yoki rejalar topilmadi' : 'No notes or tasks found in this backup file'
        );
        return;
      }

      Alert.alert(
        lang === 'uz' ? 'Zaxiradan tiklash' : 'Restore backup',
        lang === 'uz'
          ? `Faylda ${importedNotes.length} ta qayd va ${importedTasks.length} ta reja topildi.\n\nTiklashni tasdiqlaysizmi? (Mavjud qaydlar bilan birlashtiriladi)`
          : `Found ${importedNotes.length} notes and ${importedTasks.length} tasks in this file.\n\nConfirm restore? (Will merge with existing data)`,
        [
          { text: TX.cancel, style: 'cancel' },
          {
            text: TX.restore,
            onPress: () => {
              try {
                let noteCount = 0;
                for (const n of importedNotes) {
                  const title = n.title || TX.untitledNote;
                  const content = n.content || '';
                  const is_pinned = n.is_pinned ? 1 : 0;
                  const is_locked = n.is_locked ? 1 : 0;
                  const tags = n.tags || '';
                  const reminder = n.reminder_date || '';
                  const color = n.color || 'default';
                  const created_at = n.created_at || nowFormatted();
                  const updated_at = n.updated_at || nowFormatted();

                  const existing = db.getAllSync<{ id: number }>(
                    'SELECT id FROM notes WHERE title=? AND content=? AND is_deleted=0',
                    [title, content]
                  );
                  if (existing.length === 0) {
                    db.runSync(
                      'INSERT INTO notes (title,content,is_pinned,is_locked,tags,reminder_date,color,created_at,updated_at,is_deleted) VALUES (?,?,?,?,?,?,?,?,?,0)',
                      [title, content, is_pinned, is_locked, tags, reminder, color, created_at, updated_at]
                    );
                    noteCount++;
                  }
                }

                let taskCount = 0;
                for (const t of importedTasks) {
                  const title = t.title ? t.title.trim() : '';
                  const date = t.date || todayISO();
                  const is_done = t.is_done ? 1 : 0;
                  if (title) {
                    const existing = db.getAllSync<{ id: number }>(
                      'SELECT id FROM tasks WHERE title=? AND date=?',
                      [title, date]
                    );
                    if (existing.length === 0) {
                      db.runSync(
                        'INSERT INTO tasks (title,date,is_done) VALUES (?,?,?)',
                        [title, date, is_done]
                      );
                      taskCount++;
                    }
                  }
                }

                for (const tag of importedCustomTags) {
                  const clean = tag.trim().replace(/^#/, '');
                  if (clean) {
                    db.runSync('INSERT OR IGNORE INTO custom_tags (name) VALUES (?)', [clean]);
                  }
                }

                loadNotes();
                loadTasks();
                loadCustomTags();
                showToast(
                  lang === 'uz'
                    ? `Zaxiradan tiklandi: ${noteCount} qayd, ${taskCount} reja`
                    : `Restored from backup: ${noteCount} notes, ${taskCount} tasks`
                );
              } catch (err) {
                Alert.alert(lang === 'uz' ? 'Tiklashda xato' : 'Restore error', String(err));
              }
            },
          },
        ]
      );
    } catch (e) {
      Alert.alert(lang === 'uz' ? 'Faylni ochishda xato' : 'File open error', String(e));
    }
  }, [loadNotes, loadTasks, loadCustomTags, showToast, TX, lang]);

  const exportAllNotesTxt = useCallback(async () => {
    try {
      const allActiveNotes = db.getAllSync<Note>('SELECT * FROM notes WHERE is_deleted=0 ORDER BY is_pinned DESC, id DESC');
      if (allActiveNotes.length === 0) {
        Alert.alert(TX.noNotes, TX.noNotesDesc);
        return;
      }
      const lines = [
        '========================================',
        lang === 'uz' ? 'NOTELY - BARCHA QAYDLAR' : 'NOTELY - ALL NOTES',
        `${lang === 'uz' ? 'Sana' : 'Date'}: ${new Date().toLocaleDateString()}`,
        `${lang === 'uz' ? 'Qaydlar soni' : 'Notes count'}: ${allActiveNotes.length}`,
        '========================================\n',
      ];
      for (const n of allActiveNotes) {
        lines.push(`## ${n.title || TX.untitledNote}`);
        lines.push(`${lang === 'uz' ? 'Vaqt' : 'Time'}: ${n.updated_at || '—'}`);
        lines.push(htmlToPlainText(stripMediaMarkers(n.content || '')));
        lines.push('\n----------------------------------------\n');
      }
      const fullText = lines.join('\n');
      const filename = `notely_notes_${todayISO()}.txt`;
      const fileUri = `${FileSystem.documentDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(fileUri, fullText, { encoding: FileSystem.EncodingType.UTF8 });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, { mimeType: 'text/plain', dialogTitle: 'Notely All Notes' });
      } else {
        await Share.share({ title: filename, message: fullText });
      }
      showToast(TX.exportedToast);
    } catch (e) {
      Alert.alert(lang === 'uz' ? 'Xato' : 'Error', String(e));
    }
  }, [TX, showToast, lang]);

  // ── Derived items (Memoized for high performance) ─────────────────────────

  const notePlainTextMap = useMemo(() => {
    const map: Record<number, string> = {};
    for (const n of notes) {
      map[n.id] = htmlToPlainText(stripMediaMarkers(n.content || '')).trim();
    }
    return map;
  }, [notes]);

  const noteTodoStatsMap = useMemo(() => {
    const map: Record<number, { total: number; done: number }> = {};
    for (const n of notes) {
      const items = extractTodosFromHtml(n.content || '');
      if (items.length > 0) {
        map[n.id] = {
          total: items.length,
          done: items.filter(i => i.done).length,
        };
      }
    }
    return map;
  }, [notes]);

  const allAvailableTags = useMemo(() => {
    const set = new Set<string>(TX.defaultTags);
    customTags.forEach(t => set.add(t));
    notes.forEach(n => {
      parseTags(n.tags).forEach(t => set.add(t));
      const clean = notePlainTextMap[n.id] || '';
      const hashMatches = clean ? clean.match(/#([\w\u0400-\u04FF]+)/gi) : null;
      if (hashMatches) {
        hashMatches.forEach(h => set.add(h.replace('#', '')));
      }
    });
    return Array.from(set);
  }, [notes, TX.defaultTags, customTags, notePlainTextMap]);

  const sortedNotes = useMemo(() => {
    const q = query.toLowerCase().trim();
    let list = !q ? [...notes] : notes.filter(n => {
      const titleMatch = n.title.toLowerCase().includes(q);
      if (n.is_locked) {
        return titleMatch;
      }
      const contentMatch = (notePlainTextMap[n.id] || '').toLowerCase().includes(q);
      const tagMatch = (n.tags || '').toLowerCase().includes(q);
      return titleMatch || contentMatch || tagMatch;
    });

    if (selectedTag !== 'ALL') {
      if (selectedTag === '__PINNED__') {
        list = list.filter(n => n.is_pinned === 1);
      } else if (selectedTag === '__REMINDERS__') {
        list = list.filter(n => !!n.reminder_date && n.reminder_date.trim() !== '');
      } else {
        const st = selectedTag.toLowerCase();
        list = list.filter(n => {
          const inTags = parseTags(n.tags).some(t => t.toLowerCase() === st);
          const clean = (notePlainTextMap[n.id] || '').toLowerCase();
          const inContent = clean.includes(`#${st}`);
          return inTags || inContent;
        });
      }
    }

    if (sortBy === 'alpha') {
      list.sort((a, b) => (b.is_pinned - a.is_pinned) || a.title.localeCompare(b.title));
    } else if (sortBy === 'created') {
      list.sort((a, b) => (b.is_pinned - a.is_pinned) || (b.id - a.id));
    } else {
      list.sort((a, b) => {
        const pinDiff = b.is_pinned - a.is_pinned;
        if (pinDiff !== 0) return pinDiff;
        const timeDiff = parseNoteTimestamp(b.updated_at) - parseNoteTimestamp(a.updated_at);
        if (timeDiff !== 0) return timeDiff;
        return b.id - a.id;
      });
    }
    return list;
  }, [notes, query, sortBy, selectedTag, notePlainTextMap]);

  const pinnedCount = useMemo(() => notes.filter(n => n.is_pinned === 1).length, [notes]);
  const reminderCount = useMemo(() => notes.filter(n => !!n.reminder_date && n.reminder_date.trim() !== '').length, [notes]);

  const selectSortBy = useCallback(async (nextSort: 'updated' | 'created' | 'alpha') => {
    hapticSelection();
    animateLayout();
    setSortBy(nextSort);
    setSortMenuOpen(false);
    try {
      await SecureStore.setItemAsync(SORT_BY_PREF_KEY, nextSort);
    } catch (_) {}
  }, []);

  const toggleViewMode = useCallback(async () => {
    hapticSelection();
    animateLayout();
    const next = !isGrid;
    setIsGrid(next);
    try {
      await SecureStore.setItemAsync(VIEW_GRID_PREF_KEY, next ? '1' : '0');
    } catch (_) {}
  }, [isGrid]);

  const sortLabel = useMemo(() => {
    if (sortBy === 'created') return TX.sortCreated;
    if (sortBy === 'alpha') return TX.sortAlpha;
    return TX.sortUpdated;
  }, [sortBy, TX]);

  const doneCnt = useMemo(() => tasks.filter(t => t.is_done).length, [tasks]);
  const activeCnt = useMemo(() => tasks.filter(t => !t.is_done).length, [tasks]);

  const filteredTasks = useMemo(() => {
    if (taskFilter === 'active') return tasks.filter(t => !t.is_done);
    if (taskFilter === 'done') return tasks.filter(t => !!t.is_done);
    return tasks;
  }, [tasks, taskFilter]);

  const dayTasks = useMemo(() => tasks.filter(t => t.date === selDate), [tasks, selDate]);
  const dayNotes = useMemo(() => {
    const parts = selDate.split('-');
    const formattedSel = parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : '';
    return notes.filter(n => {
      if (n.is_deleted) return false;
      if (n.reminder_date === selDate) return true;
      if (formattedSel && n.created_at && n.created_at.startsWith(formattedSel)) return true;
      return false;
    });
  }, [notes, selDate]);

  const totalWords = useMemo(() => notes.reduce((acc, n) => {
    const text = notePlainTextMap[n.id] || '';
    return acc + (text ? text.split(/\s+/).filter(Boolean).length : 0);
  }, 0), [notes, notePlainTextMap]);

  // ── Selection Action Bar ──────────────────────────────────────────────────

  const SelectionBar = useCallback(({
    count, total, onSelectAll, onCancel, onDelete, onMarkDone, onShare,
  }: {
    count: number; total: number;
    onSelectAll: () => void; onCancel: () => void;
    onDelete: () => void; onMarkDone?: () => void; onShare?: () => void;
  }) => (
    <View style={[S.selBar, { backgroundColor: C.surface, borderColor: C.border }]}>
      <TouchableOpacity onPress={onCancel} style={S.selBtn}>
        <Text style={[S.selBtnTxt, { color: C.text2, fontFamily: HV_FONT }]}>{TX.cancel}</Text>
      </TouchableOpacity>
      <Text style={[S.selCountTxt, { color: C.text, fontFamily: HV_FONT }]}>
        {count} {TX.selected}
      </Text>
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
        <TouchableOpacity onPress={onSelectAll} style={[S.selBtn, { backgroundColor: C.card }]}>
          <Text style={[S.selBtnTxt, { color: C.text, fontFamily: HV_FONT }]}>
            {count === total && total > 0 ? TX.deselectAll : TX.selectAll}
          </Text>
        </TouchableOpacity>
        {onShare && (
          <TouchableOpacity onPress={onShare} disabled={count === 0} style={[S.selBtn, { backgroundColor: C.card, opacity: count > 0 ? 1 : 0.4 }]}>
            <Text style={[S.selBtnTxt, { color: C.primary, fontFamily: HV_FONT }]}>↗</Text>
          </TouchableOpacity>
        )}
        {onMarkDone && (
          <TouchableOpacity onPress={onMarkDone} style={[S.selBtn, { backgroundColor: C.primary }]}>
            <Text style={[S.selBtnTxt, { color: '#FFF', fontFamily: HV_FONT }]}>✓</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          onPress={onDelete}
          disabled={count === 0}
          style={[S.selBtn, { backgroundColor: count > 0 ? C.danger : C.border2, opacity: count > 0 ? 1 : 0.4 }]}
        >
          <Text style={[S.selBtnTxt, { color: '#FFF', fontFamily: HV_FONT }]}>✕</Text>
        </TouchableOpacity>
      </View>
    </View>
  ), [C, TX]);

  // ── Month Calendar (100% Responsive 7-Column Grid) ────────────────────────

  const calendarRows = useMemo(() => {
    const firstWd = new Date(calYear, calMon, 1).getDay();
    const offset = (firstWd + 6) % 7; // Monday is 0
    const daysInMonth = new Date(calYear, calMon + 1, 0).getDate();
    const prevMonthDays = new Date(calYear, calMon, 0).getDate();

    const cells: Array<{ day: number; currentMonth: boolean; iso: string; year: number; month: number }> = [];

    // Previous month trailing days
    for (let i = offset - 1; i >= 0; i--) {
      const pDay = prevMonthDays - i;
      const pMon = calMon === 0 ? 11 : calMon - 1;
      const pYear = calMon === 0 ? calYear - 1 : calYear;
      cells.push({
        day: pDay,
        currentMonth: false,
        iso: isoDate(pYear, pMon, pDay),
        year: pYear,
        month: pMon,
      });
    }

    // Current month days
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        currentMonth: true,
        iso: isoDate(calYear, calMon, d),
        year: calYear,
        month: calMon,
      });
    }

    // Next month leading days to complete the 7-day row
    let nextD = 1;
    while (cells.length % 7 !== 0) {
      const nMon = calMon === 11 ? 0 : calMon + 1;
      const nYear = calMon === 11 ? calYear + 1 : calYear;
      cells.push({
        day: nextD,
        currentMonth: false,
        iso: isoDate(nYear, nMon, nextD),
        year: nYear,
        month: nMon,
      });
      nextD++;
    }

    // Split into rows of 7
    const rows: Array<typeof cells> = [];
    for (let i = 0; i < cells.length; i += 7) {
      rows.push(cells.slice(i, i + 7));
    }
    return rows;
  }, [calYear, calMon]);

  const MonthCalendar = useCallback(() => (
    <View style={[S.calCard, { backgroundColor: C.surface, borderColor: C.border }]}>
      {/* Month Navigation Row */}
      <View style={S.calNavRow}>
        <TouchableOpacity
          onPress={() => {
            if (calMon === 0) { setCalYear(y => y - 1); setCalMon(11); }
            else setCalMon(m => m - 1);
          }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={[S.calNavBtn, { backgroundColor: C.card, borderColor: C.border }]}
        >
          <Text style={[S.calNavArrow, { color: C.text }]}>‹</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setDatePickerOpen(true)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
          activeOpacity={0.7}
        >
          <Text style={[S.calTitle, { color: C.text, fontFamily: HV_FONT }]}>
            {TX.months[calMon]} {calYear}
          </Text>
          <Text style={{ color: C.text3, fontSize: 11 }}>▾</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => {
            if (calMon === 11) { setCalYear(y => y + 1); setCalMon(0); }
            else setCalMon(m => m + 1);
          }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={[S.calNavBtn, { backgroundColor: C.card, borderColor: C.border }]}
        >
          <Text style={[S.calNavArrow, { color: C.text }]}>›</Text>
        </TouchableOpacity>
      </View>

      {/* Weekday Header Row */}
      <View style={S.calWkRow}>
        {TX.weekdays.map(d => (
          <View key={d} style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[S.calWkLbl, { color: C.text3, fontFamily: HV_FONT }]}>{d}</Text>
          </View>
        ))}
      </View>

      {/* Grid Rows (Responsive flex: 1 per column) */}
      <View style={{ gap: 4 }}>
        {calendarRows.map((row, rIdx) => (
          <View key={`r-${rIdx}`} style={{ flexDirection: 'row', width: '100%', alignItems: 'center' }}>
            {row.map(cell => {
              const isSel = cell.iso === selDate;
              const isToday = cell.iso === TODAY;
              const hasOpen = tasks.some(t => t.date === cell.iso && !t.is_done);
              const hasDone = tasks.some(t => t.date === cell.iso && !!t.is_done);
              const hasNoteRem = notes.some(n => (n.reminder_date === cell.iso || (cell.iso && n.created_at && n.created_at.startsWith(`${cell.iso.split('-')[2]}.${cell.iso.split('-')[1]}.${cell.iso.split('-')[0]}`))) && !n.is_deleted);

              return (
                <View key={cell.iso} style={{ flex: 1, alignItems: 'center' }}>
                  <TouchableOpacity
                    style={[
                      S.calDayCell,
                      isSel && { backgroundColor: C.primary },
                      !isSel && isToday && { borderWidth: 1.5, borderColor: C.primary },
                    ]}
                    onPress={() => {
                      setSelDate(cell.iso);
                      if (!cell.currentMonth) {
                        setCalYear(cell.year);
                        setCalMon(cell.month);
                      }
                    }}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        S.calDayNum,
                        { color: cell.currentMonth ? C.text : C.text3, opacity: cell.currentMonth ? 1 : 0.4 },
                        isSel && { color: '#FFF', fontWeight: '800', opacity: 1 },
                        !isSel && isToday && { color: C.primary, fontWeight: '800', opacity: 1 },
                      ]}
                    >
                      {cell.day}
                    </Text>

                    {/* Indicator dots */}
                    <View style={{ flexDirection: 'row', gap: 2, height: 4, marginTop: 1 }}>
                      {hasOpen && <View style={[S.dot, { backgroundColor: isSel ? '#FFF' : C.primary }]} />}
                      {hasDone && <View style={[S.dot, { backgroundColor: isSel ? 'rgba(255,255,255,0.7)' : C.text3 }]} />}
                      {hasNoteRem && <View style={[S.dot, { backgroundColor: isSel ? '#FDE047' : '#F59E0B' }]} />}
                    </View>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  ), [calYear, calMon, selDate, TODAY, tasks, notes, calendarRows, C, TX]);

  const shareSelectedNotes = useCallback(async () => {
    if (selNoteIds.length === 0) return;
    const selected = notes.filter(n => selNoteIds.includes(n.id));
    const fullText = selected.map(n => {
      const cleanBody = notePlainTextMap[n.id] || '';
      return `## ${n.title || TX.untitledNote}\n${cleanBody}`;
    }).join('\n\n---\n\n');
    try {
      await Share.share({ title: 'Notely Notes', message: fullText });
    } catch (e) { console.error(e); }
  }, [notes, selNoteIds, TX.untitledNote, notePlainTextMap]);

  // ─────────────────────────────────────────────────────────────────────────
  // ── MAIN RENDER ───────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────

  return (
    <GestureHandlerRootView style={[S.root, { backgroundColor: C.bg }]}>
      <StatusBar
        barStyle={C.status}
        {...(Platform.OS === 'android' ? { backgroundColor: C.bg, translucent: false } : {})}
      />

      {/* ══ NOTES TAB ══════════════════════════════════════════════════════ */}
      {tab === 'notes' && (
        <View style={[S.screen, { backgroundColor: C.bg, paddingHorizontal: 10 }]}>
          {noteSelectMode ? (
            <View style={S.evernoteSelectHeader}>
              <View style={S.evernoteSelectHeaderTop}>
                <View>
                  <View style={S.evernoteSelectSubRow}>
                    <IconDoc size={14} color={C.text3} strokeWidth={1.8} />
                    <Text style={[S.evernoteSelectSubTxt, { color: C.text3, fontFamily: HV_FONT }]}>
                      {selectedTag === 'ALL'
                        ? (lang === 'uz' ? 'Barcha qaydlar' : 'All notes')
                        : selectedTag === '__PINNED__'
                        ? TX.pinnedNotes
                        : selectedTag === '__REMINDERS__'
                        ? TX.withReminders
                        : `#${selectedTag}`}
                    </Text>
                  </View>
                  <Text style={[S.evernoteSelectTitle, { color: C.text, fontFamily: HV_FONT }]}>
                    {selNoteIds.length} {lang === 'uz' ? 'tanlandi' : 'selected'}
                  </Text>
                </View>

                {/* Toggle Select All */}
                <TouchableOpacity
                  onPress={() => {
                    if (selNoteIds.length === sortedNotes.length) setSelNoteIds([]);
                    else setSelNoteIds(sortedNotes.map(n => n.id));
                  }}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  style={{ padding: 6 }}
                >
                  <IconDotsHorizontal size={24} color={C.primary} />
                </TouchableOpacity>
              </View>

              <View style={S.evernoteSectionHeader}>
                <Text style={[S.evernoteSectionCount, { color: C.text3, fontFamily: HV_FONT }]}>
                  {sortedNotes.length} {lang === 'uz' ? 'TA QAYD' : 'NOTES'}
                </Text>
              </View>
            </View>
          ) : (
            <View>
              {showSearchInHeader ? (
                /* ══ ACTIVE SEARCH TOP BAR (Inline next to menu) ══════════ */
                <View style={S.evernoteTopBar}>
                  <TouchableOpacity
                    onPress={() => { hapticSelection(); openSidebar(); }}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={S.hamburgerWrap}
                    activeOpacity={0.7}
                  >
                    <View style={[S.ham, { backgroundColor: C.text }]} />
                    <View style={[S.ham, { backgroundColor: C.text, width: 16 }]} />
                    <View style={[S.ham, { backgroundColor: C.text }]} />
                  </TouchableOpacity>

                  <View style={[S.evernoteSearchInputWrap, { backgroundColor: C.surface, borderColor: C.border, marginLeft: 12 }]}>
                    <IconSearch size={16} color={C.text3} />
                    <TextInput
                      style={[S.evernoteSearchInput, { color: C.text, fontFamily: HV_FONT }]}
                      placeholder={lang === 'uz' ? 'Qaydlarni qidirish...' : 'Search notes...'}
                      placeholderTextColor={C.text3}
                      value={query}
                      onChangeText={setQuery}
                      autoFocus
                      returnKeyType="search"
                      selectionColor={C.primary}
                    />
                    {!!query && (
                      <TouchableOpacity
                        onPress={() => setQuery('')}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={{ padding: 4 }}
                      >
                        <IconClose size={13} color={C.text3} strokeWidth={2.3} />
                      </TouchableOpacity>
                    )}
                  </View>

                  <TouchableOpacity
                    onPress={() => {
                      setShowSearchInHeader(false);
                      setQuery('');
                    }}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    style={{ paddingLeft: 10, paddingRight: 4, height: 40, justifyContent: 'center' }}
                  >
                    <Text style={[S.evernoteSearchCancelTxt, { color: C.primary, fontFamily: HV_FONT }]}>
                      {lang === 'uz' ? 'Bekor' : 'Cancel'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                /* ══ STANDARD TOP BAR (Unified Drawer + Brand + Actions) ═══ */
                <View style={S.evernoteTopBar}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexShrink: 0 }}>
                    <TouchableOpacity
                      onPress={() => { hapticSelection(); openSidebar(); }}
                      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                      style={S.hamburgerWrap}
                      activeOpacity={0.7}
                    >
                      <View style={[S.ham, { backgroundColor: C.text }]} />
                      <View style={[S.ham, { backgroundColor: C.text, width: 16 }]} />
                      <View style={[S.ham, { backgroundColor: C.text }]} />
                    </TouchableOpacity>

                    <Text
                      key={fontsLoaded ? 'top-brand-loaded' : 'top-brand-init'}
                      numberOfLines={1}
                      style={{
                        fontSize: 20,
                        lineHeight: 25,
                        color: C.text,
                        fontFamily: fontsLoaded ? 'PlusJakartaSans_800ExtraBold' : undefined,
                        fontWeight: fontsLoaded ? undefined : '800',
                        includeFontPadding: false,
                        paddingRight: 4,
                      }}
                    >
                      Notely
                    </Text>
                  </View>

                  {/* Right: Search, Filter, More icons */}
                  <View style={S.evernoteTopActions}>
                    <TouchableOpacity
                      onPress={() => setShowSearchInHeader(true)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      style={S.topActionBtn}
                    >
                      <IconSearch size={22} color={C.headerIcon} />
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => setSortMenuOpen(true)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      style={S.topActionBtn}
                    >
                      <IconFilterLines size={22} color={sortBy !== 'updated' || sortMenuOpen ? C.text : C.headerIcon} />
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => setMoreMenuOpen(true)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      style={S.topActionBtn}
                    >
                      <IconDotsHorizontal size={22} color={moreMenuOpen ? C.text : C.headerIcon} />
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* ══ TOP-RIGHT "MORE" DROPDOWN MENU ════════════════════════════ */}
              <Modal
                visible={moreMenuOpen}
                transparent
                animationType="fade"
                onRequestClose={() => setMoreMenuOpen(false)}
              >
                <TouchableOpacity
                  style={S.menuBackdrop}
                  activeOpacity={1}
                  onPress={() => setMoreMenuOpen(false)}
                >
                  <View style={[S.evernoteDropdownMenu, { backgroundColor: C.card, borderColor: C.border }]}>
                    <TouchableOpacity
                      style={S.evernoteDropdownItem}
                      activeOpacity={0.7}
                      onPress={() => {
                        setMoreMenuOpen(false);
                        setNoteSelectMode(true);
                      }}
                    >
                      <View style={{ marginRight: 10 }}>
                        <IconCheckList size={18} color={C.text} />
                      </View>
                      <Text style={[S.evernoteDropdownItemTxt, { color: C.text, fontFamily: HV_FONT }]}>
                        {lang === 'uz' ? 'Qaydlarni tanlash' : 'Select notes'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              </Modal>

              {/* Section Count Header + Active Sort Pill & Grid/List Toggle */}
              <View style={S.evernoteSectionHeader}>
                <Text style={[S.evernoteSectionCount, { color: C.text3, fontFamily: HV_FONT }]}>
                  {query
                    ? `${sortedNotes.length} ${lang === 'uz' ? 'TA TOPILDI' : 'FOUND'}`
                    : `${sortedNotes.length} ${lang === 'uz' ? 'TA QAYD' : 'NOTES'}`
                  }
                </Text>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setSortMenuOpen(true)}
                    style={[
                      S.sortPill,
                      {
                        backgroundColor: sortBy !== 'updated' ? (theme === 'dark' ? '#27272A' : '#E5E7EB') : C.card,
                        borderColor: sortBy !== 'updated' ? (theme === 'dark' ? '#3F3F46' : '#CBD5E1') : C.border,
                      },
                    ]}
                    activeOpacity={0.7}
                  >
                    <IconSortArrows size={13} color={sortBy !== 'updated' ? C.text : C.text2} strokeWidth={2} />
                    <Text
                      style={[
                        S.sortPillTxt,
                        {
                          color: sortBy !== 'updated' ? C.text : C.text2,
                          fontWeight: sortBy !== 'updated' ? '700' : '600',
                          fontFamily: HV_FONT,
                        },
                      ]}
                    >
                      {sortLabel}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={toggleViewMode}
                    style={[S.viewToggleBtn, { backgroundColor: C.card, borderColor: C.border }]}
                    activeOpacity={0.7}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    {isGrid ? <IconListView size={16} color={C.text2} /> : <IconGridView size={16} color={C.text2} />}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}

          {/* Active Filter Banner if a Tag/Folder is Selected */}
          {selectedTag !== 'ALL' && (
            <View style={[S.activeFilterBanner, { backgroundColor: C.card, borderColor: C.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                <IconNotebook size={15} color={C.text2} />
                <Text style={{ color: C.text, fontSize: 13, fontFamily: HV_FONT, fontWeight: '700' }} numberOfLines={1}>
                  {selectedTag === '__PINNED__'
                    ? TX.pinnedNotes
                    : selectedTag === '__REMINDERS__'
                    ? TX.withReminders
                    : `#${selectedTag}`}
                </Text>
                <Text style={{ color: C.text3, fontSize: 12, fontFamily: HV_FONT }}>
                  ({sortedNotes.length})
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => { hapticSelection(); animateLayout(); setSelectedTag('ALL'); }}
                style={[S.activeFilterClear, { backgroundColor: theme === 'dark' ? '#27272A' : '#F3F4F6', borderColor: C.border, flexDirection: 'row', alignItems: 'center', gap: 5 }]}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={{ color: C.text2, fontSize: 11.5, fontFamily: HV_FONT, fontWeight: '700' }}>
                  {TX.clearFilter}
                </Text>
                <IconClose size={10} color={C.text2} strokeWidth={2.4} />
              </TouchableOpacity>
            </View>
          )}

          <GestureDetector gesture={pullPan}>
            <View style={{ flex: 1, overflow: 'hidden' }}>
            {/* Pull-to-refresh calm monochrome indicator revealed as notes slide down */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: PULL_HOLD_HEIGHT,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pullAnim.interpolate({
                  inputRange: [0, 14, PULL_THRESHOLD],
                  outputRange: [0, 0.45, 1],
                  extrapolate: 'clamp',
                }),
                transform: [
                  {
                    scale: pullAnim.interpolate({
                      inputRange: [0, PULL_THRESHOLD],
                      outputRange: [0.72, 1],
                      extrapolate: 'clamp',
                    }),
                  },
                ],
              }}
            >
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: theme === 'dark' ? '#242529' : '#F3F4F6',
                  borderWidth: 1,
                  borderColor: C.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isRefreshing ? (
                  <ActivityIndicator size="small" color={C.text2} />
                ) : (
                  <Animated.View
                    style={{
                      transform: [
                        {
                          rotate: pullAnim.interpolate({
                            inputRange: [0, PULL_THRESHOLD - 8, PULL_THRESHOLD],
                            outputRange: ['0deg', '0deg', '180deg'],
                            extrapolate: 'clamp',
                          }),
                        },
                      ],
                    }}
                  >
                    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
                      <Path
                        d="M12 5v14M6 13l6 6 6-6"
                        stroke={C.text2}
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </Svg>
                  </Animated.View>
                )}
              </View>
            </Animated.View>

            <Animated.View style={{ flex: 1, transform: [{ translateY: pullAnim }] }}>
              {sortedNotes.length === 0 ? (
                <View style={S.empty}>
                  <View style={{ marginBottom: 12 }}>
                    <IconEmptyNotes size={60} color={C.text3} accent={C.primary} />
                  </View>
                  <Text style={[S.emptyT, { color: C.text2, fontFamily: HV_FONT }]}>
                    {query ? TX.notFound : TX.noNotes}
                  </Text>
                  {!query && <Text style={[S.emptyD, { color: C.text3, fontFamily: HV_FONT }]}>{TX.noNotesDesc}</Text>}
                </View>
              ) : (
                <RNGHFlatList
                  key={isGrid ? 'notes_grid' : 'notes_list'}
                  data={sortedNotes}
                  keyExtractor={n => n.id.toString()}
                  numColumns={isGrid ? 2 : 1}
                  columnWrapperStyle={isGrid ? { gap: CARD_GRID_GAP } : undefined}
                  contentContainerStyle={{ gap: CARD_GRID_GAP, paddingBottom: 130 }}
                  initialNumToRender={10}
                  maxToRenderPerBatch={10}
                  windowSize={5}
                  overScrollMode="never"
                  yieldsToContinuousGestures={true}
                  requireToFail={isListAtTop && !isRefreshing ? pullPan : undefined}
                  onScroll={handleListScroll}
                  scrollEventThrottle={16}
              renderItem={({ item: n }) => {
                const isSelected = selNoteIds.includes(n.id);
                const titleStr = n.title.trim() || TX.untitledNote || 'Untitled note';
                const dateStr = formatEvernoteDate(n.updated_at || n.created_at, lang);
                const firstImage = (n.content || '').match(/!\[.*?\]\((.*?)\)/)?.[1];
                const hasAudio = /\[🎙 Ovozli qayd\]\(/.test(n.content || '');
                const noteTags = parseTags(n.tags);
                const cleanContentText = notePlainTextMap[n.id] || '';
                const todoStat = noteTodoStatsMap[n.id];

                const accentKey = (n.color && n.color in NOTE_ACCENTS ? n.color : 'default') as NoteAccentKey;
                const accentPalette = NOTE_ACCENTS[accentKey][theme === 'dark' ? 'dark' : 'light'];
                const hasAccent = accentKey !== 'default';

                const cardBg = isSelected
                  ? C.selectedBg
                  : (hasAccent ? accentPalette.bg : C.card);
                const cardBorder = isSelected
                  ? C.primary
                  : (hasAccent ? accentPalette.border : C.border);

                return (
                  <TouchableOpacity
                    style={[
                      isGrid ? S.card : S.cardList,
                      {
                        backgroundColor: cardBg,
                        borderColor: cardBorder,
                        borderWidth: isSelected ? 1.5 : 1,
                        overflow: 'hidden',
                      },
                    ]}
                    onPress={() => {
                      if (noteSelectMode) {
                        hapticSelection();
                        setSelNoteIds(prev => prev.includes(n.id) ? prev.filter(id => id !== n.id) : [...prev, n.id]);
                      } else {
                        if (n.is_locked) {
                          promptUnlockNote(n);
                        } else {
                          setActiveNote(n);
                          setIsEditorOpen(true);
                        }
                      }
                    }}
                    onLongPress={() => {
                      if (!noteSelectMode) {
                        hapticMedium();
                        setCardMenuNote(n);
                      }
                    }}
                    delayLongPress={320}
                    activeOpacity={0.75}
                  >
                    {/* Colored Accent Top Strip */}
                    {hasAccent && (
                      <View style={[S.cardAccentTopBar, { backgroundColor: accentPalette.bar }]} />
                    )}

                    <View style={isGrid ? { flex: 1 } : { flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 4 }}>
                          <Text
                            style={[S.cardTitle, { color: C.text, fontFamily: HV_FONT, flex: 1, marginRight: 6 }]}
                            numberOfLines={isGrid ? 2 : 1}
                          >
                            {titleStr}
                          </Text>

                          {/* Status Icons: Pin & Lock or Select Check */}
                          {noteSelectMode ? (
                            isSelected ? (
                              <View style={S.evernoteSelCheck}>
                                <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800' }}>✓</Text>
                              </View>
                            ) : (
                              <View style={S.evernoteUnselCircle} />
                            )
                          ) : (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 }}>
                              {!!n.is_pinned && (
                                <IconStar size={13} color="#F59E0B" fill="#F59E0B" strokeWidth={1.8} />
                              )}
                              {!!n.is_locked && (
                                <IconLock size={13} color={C.text2} strokeWidth={2} />
                              )}
                            </View>
                          )}
                        </View>

                        {/* Grid Thumbnail */}
                        {isGrid && firstImage && !n.is_locked ? (
                          <View style={S.cardThumbWrap}>
                            <Image
                              source={{ uri: firstImage }}
                              style={S.cardThumbImg}
                              resizeMode="cover"
                            />
                          </View>
                        ) : null}

                        <Text
                          style={[S.cardPrev, { color: n.is_locked ? C.text3 : C.text2, fontFamily: HV_FONT }]}
                          numberOfLines={isGrid ? (firstImage ? 2 : (hasAudio || !!todoStat || !!n.reminder_date || noteTags.length > 0 ? 5 : 7)) : 2}
                        >
                          {n.is_locked ? (TX.noteLockedDesc || TX.noteLocked) : (cleanContentText || '—')}
                        </Text>

                        {/* Audio, Reminder, Checklist & Tags Badges */}
                        {!n.is_locked && (hasAudio || !!todoStat || !!n.reminder_date || noteTags.length > 0) && (
                          <View style={S.cardBadgesRow}>
                            {!!n.reminder_date && (
                              <View style={[S.cardAudioPill, { backgroundColor: C.primarySubtle }]}>
                                <IconBell size={10} color={C.primary} strokeWidth={2.1} />
                                <Text style={[S.cardAudioTxt, { color: C.primary, fontFamily: HV_FONT }]} numberOfLines={1}>
                                  {n.reminder_date}
                                </Text>
                              </View>
                            )}
                            {todoStat && (
                              <View style={[S.cardAudioPill, { backgroundColor: theme === 'dark' ? '#27272A' : '#F3F4F6' }]}>
                                <IconCheckSquare size={10.5} color={C.text2} strokeWidth={2.1} />
                                <Text style={[S.cardAudioTxt, { color: C.text2, fontFamily: HV_FONT }]}>
                                  {todoStat.done}/{todoStat.total}
                                </Text>
                              </View>
                            )}
                            {hasAudio && (
                              <View style={[S.cardAudioPill, { backgroundColor: theme === 'dark' ? '#27272A' : '#F3F4F6' }]}>
                                <IconAudioWave size={10} color={C.text2} />
                                <Text style={[S.cardAudioTxt, { color: C.text2, fontFamily: HV_FONT }]}>Audio</Text>
                              </View>
                            )}
                            {noteTags.slice(0, 2).map(t => (
                              <View key={t} style={[S.cardTagBadge, { backgroundColor: theme === 'dark' ? '#2A2B30' : '#F3F4F6', borderColor: C.border }]}>
                                <Text style={[S.cardTagTxt, { color: C.text2, fontFamily: HV_FONT }]} numberOfLines={1}>
                                  #{t}
                                </Text>
                              </View>
                            ))}
                            {noteTags.length > 2 && (
                              <Text style={[S.cardTagMore, { color: C.text3, fontFamily: HV_FONT }]}>
                                +{noteTags.length - 2}
                              </Text>
                            )}
                          </View>
                        )}
                      </View>

                      {/* List View Square Thumbnail on Right */}
                      {!isGrid && firstImage && !n.is_locked ? (
                        <View style={S.cardListThumbWrap}>
                          <Image
                            source={{ uri: firstImage }}
                            style={S.cardThumbImg}
                            resizeMode="cover"
                          />
                        </View>
                      ) : null}
                    </View>

                    <View style={S.cardFooterRow}>
                      <Text style={[S.cardTime, { color: C.text3, fontFamily: HV_FONT }]} numberOfLines={1}>
                        {dateStr}
                      </Text>
                      {!noteSelectMode && (
                        <TouchableOpacity
                          onPress={() => setCardMenuNote(n)}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                          style={S.cardMoreBtn}
                          activeOpacity={0.65}
                        >
                          <IconDotsHorizontal size={16} color={C.text3} />
                        </TouchableOpacity>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              }}
                />
              )}
            </Animated.View>
            </View>
          </GestureDetector>

          {!noteSelectMode && !isAppLocked && (
            <Animated.View
              style={[
                S.evernoteFabWrap,
                {
                  transform: [{ translateY: dockTranslateY }],
                  opacity: dockOpacity,
                },
              ]}
              pointerEvents={isDockHidden.current ? 'none' : 'auto'}
            >
              <TouchableOpacity
                style={S.evernoteFab}
                onPress={() => {
                  hapticLight();
                  if (selectedTag !== 'ALL' && selectedTag !== '__PINNED__' && selectedTag !== '__REMINDERS__') {
                    setActiveNote({ tags: selectedTag });
                  } else if (selectedTag === '__PINNED__') {
                    setActiveNote({ is_pinned: 1 });
                  } else {
                    setActiveNote({});
                  }
                  setIsEditorOpen(true);
                }}
                activeOpacity={0.85}
              >
                <IconNoteAdd size={24} color="#FFFFFF" />
              </TouchableOpacity>
            </Animated.View>
          )}
        </View>
      )}

      {/* ══ FOLDERS TAB ═════════════════════════════════════════════════════ */}
      {tab === 'folders' && (
        <ScrollView
          style={[S.screen, { backgroundColor: C.bg }]}
          contentContainerStyle={{ paddingBottom: 120 }}
          onScroll={handleListScroll}
          scrollEventThrottle={16}
        >
          <View style={S.topBarRow}>
            <TouchableOpacity
              onPress={() => { hapticSelection(); openSidebar(); }}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              style={S.hamburgerWrap}
            >
              <View style={[S.ham, { backgroundColor: C.text }]} />
              <View style={[S.ham, { backgroundColor: C.text, width: 16 }]} />
              <View style={[S.ham, { backgroundColor: C.text }]} />
            </TouchableOpacity>

            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginLeft: 8 }}>
              <Text style={{ fontSize: 20, fontWeight: '700', color: C.text, fontFamily: HV_FONT }}>
                {TX.folders}
              </Text>

              <TouchableOpacity
                onPress={() => setNewFolderModal(true)}
                style={[S.addFolderPill, { backgroundColor: C.card, borderColor: C.border }]}
                activeOpacity={0.7}
              >
                <Text style={{ color: C.primary, fontSize: 13, fontWeight: '700', fontFamily: HV_FONT }}>
                  {TX.newFolder} +
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Quick Sections (Smart Folders) */}
          <Text style={[S.sectionLbl, { color: C.text3, fontFamily: HV_FONT, marginTop: 14, marginBottom: 8 }]}>
            {TX.quickSections}
          </Text>

          <View style={[S.folderSmartCard, { backgroundColor: C.card, borderColor: C.border }]}>
            {/* 1. All Notes */}
            <TouchableOpacity
              style={S.folderRow}
              onPress={() => { hapticSelection(); animateLayout(); setSelectedTag('ALL'); setTab('notes'); }}
              activeOpacity={0.7}
            >
              <View style={[S.folderIconBox, { backgroundColor: 'rgba(5, 196, 107, 0.14)' }]}>
                <IconDoc size={18} color="#05C46B" />
              </View>
              <Text style={[S.folderTitle, { color: C.text }]}>{TX.allNotes}</Text>
              <Text style={[S.folderCount, { color: C.text3 }]}>{notes.length}</Text>
              <IconChevronRight size={16} color={C.text3} strokeWidth={2} />
            </TouchableOpacity>

            <View style={[S.folderDivider, { backgroundColor: C.border }]} />

            {/* 2. Pinned Notes */}
            <TouchableOpacity
              style={S.folderRow}
              onPress={() => { hapticSelection(); animateLayout(); setSelectedTag('__PINNED__'); setTab('notes'); }}
              activeOpacity={0.7}
            >
              <View style={[S.folderIconBox, { backgroundColor: 'rgba(245, 158, 11, 0.14)' }]}>
                <IconStar size={18} color="#F59E0B" fill="#F59E0B" />
              </View>
              <Text style={[S.folderTitle, { color: C.text }]}>{TX.pinnedNotes}</Text>
              <Text style={[S.folderCount, { color: C.text3 }]}>{pinnedCount}</Text>
              <IconChevronRight size={16} color={C.text3} strokeWidth={2} />
            </TouchableOpacity>

            <View style={[S.folderDivider, { backgroundColor: C.border }]} />

            {/* 3. With Reminders */}
            <TouchableOpacity
              style={S.folderRow}
              onPress={() => { hapticSelection(); animateLayout(); setSelectedTag('__REMINDERS__'); setTab('notes'); }}
              activeOpacity={0.7}
            >
              <View style={[S.folderIconBox, { backgroundColor: 'rgba(59, 130, 246, 0.14)' }]}>
                <IconCalendar size={18} color="#3B82F6" />
              </View>
              <Text style={[S.folderTitle, { color: C.text }]}>{TX.withReminders}</Text>
              <Text style={[S.folderCount, { color: C.text3 }]}>{reminderCount}</Text>
              <IconChevronRight size={16} color={C.text3} strokeWidth={2} />
            </TouchableOpacity>

            <View style={[S.folderDivider, { backgroundColor: C.border }]} />

            {/* 4. Trash */}
            <TouchableOpacity
              style={S.folderRow}
              onPress={() => { hapticSelection(); setTrashOpen(true); }}
              activeOpacity={0.7}
            >
              <View style={[S.folderIconBox, { backgroundColor: 'rgba(239, 68, 68, 0.14)' }]}>
                <IconTrash size={18} color="#EF4444" />
              </View>
              <Text style={[S.folderTitle, { color: C.text }]}>{TX.trash}</Text>
              <Text style={[S.folderCount, { color: C.text3 }]}>{trashNotes.length}</Text>
              <IconChevronRight size={16} color={C.text3} strokeWidth={2} />
            </TouchableOpacity>
          </View>

          {/* Categories & Tags */}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, marginBottom: 8 }}>
            <Text style={[S.sectionLbl, { color: C.text3, fontFamily: HV_FONT, marginBottom: 0 }]}>
              {TX.categoriesAndTags} ({allAvailableTags.length})
            </Text>
          </View>

          {allAvailableTags.length === 0 ? (
            <View style={[S.folderSmartCard, { backgroundColor: C.card, borderColor: C.border, padding: 24, alignItems: 'center' }]}>
              <Text style={{ color: C.text3, fontSize: 14, fontFamily: HV_FONT, textAlign: 'center' }}>
                {TX.noNotesInTag}
              </Text>
            </View>
          ) : (
            <View style={[S.folderSmartCard, { backgroundColor: C.card, borderColor: C.border }]}>
              {allAvailableTags.map((tag, idx) => {
                const isCustom = customTags.includes(tag);
                const count = notes.filter(n =>
                  parseTags(n.tags).some(t => t.toLowerCase() === tag.toLowerCase()) ||
                  (notePlainTextMap[n.id] || '').toLowerCase().includes(`#${tag.toLowerCase()}`)
                ).length;
                return (
                  <View key={tag}>
                    {idx > 0 && <View style={[S.folderDivider, { backgroundColor: C.border }]} />}
                    <TouchableOpacity
                      style={S.folderRow}
                      onPress={() => {
                        setSelectedTag(tag);
                        setTab('notes');
                      }}
                      activeOpacity={0.7}
                    >
                      <View style={[S.folderIconBox, { backgroundColor: theme === 'dark' ? '#27272A' : '#F3F4F6' }]}>
                        <Text style={{ color: C.text2, fontWeight: '700', fontSize: 16 }}>#</Text>
                      </View>
                      <Text style={[S.folderTitle, { color: C.text }]}>{tag}</Text>
                      <Text style={[S.folderCount, { color: C.text3 }]}>{count}</Text>
                      {isCustom && (
                        <TouchableOpacity
                          onPress={() => deleteCustomTag(tag)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          style={{ padding: 6, marginRight: 2 }}
                        >
                          <IconTrash size={15} color={C.danger} />
                        </TouchableOpacity>
                      )}
                      <IconChevronRight size={16} color={C.text3} strokeWidth={2} />
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}

      {/* ══ EVERNOTE BOTTOM BAR (Selection mode or Floating Dock) ═════════ */}
      {noteSelectMode ? (
        <View style={[S.evernoteSelectBottomBar, { backgroundColor: C.bg, borderTopColor: C.border }]}>
          {/* Left: Clear Selection */}
          <TouchableOpacity
            onPress={() => {
              setSelNoteIds([]);
              setNoteSelectMode(false);
            }}
            hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
            style={{ paddingVertical: 8, paddingHorizontal: 4 }}
          >
            <Text style={{ color: C.primary, fontSize: 16, fontWeight: '600', fontFamily: HV_FONT }}>
              {lang === 'uz' ? 'Bekor qilish' : 'Clear selection'}
            </Text>
          </TouchableOpacity>

          {/* Right: Actions */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
            {/* Tag / Category button */}
            <TouchableOpacity
              onPress={() => {
                if (selNoteIds.length > 0) setBulkTagModal(true);
              }}
              disabled={selNoteIds.length === 0}
              style={{ opacity: selNoteIds.length > 0 ? 1 : 0.35, padding: 4 }}
              hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}
            >
              <IconNotebook size={22} color={C.text2} strokeWidth={1.9} />
            </TouchableOpacity>

            {/* Share button */}
            <TouchableOpacity
              onPress={shareSelectedNotes}
              disabled={selNoteIds.length === 0}
              style={{ opacity: selNoteIds.length > 0 ? 1 : 0.35, padding: 4 }}
              hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}
            >
              <IconShare size={19} color={C.text2} />
            </TouchableOpacity>

            {/* Trash button */}
            <TouchableOpacity
              onPress={bulkMoveNotesToTrash}
              disabled={selNoteIds.length === 0}
              style={{ opacity: selNoteIds.length > 0 ? 1 : 0.35, padding: 4 }}
              hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}
            >
              <IconTrash size={19} color={selNoteIds.length > 0 ? C.danger : C.text3} />
            </TouchableOpacity>

            {/* Select All Toggle (•••) */}
            <TouchableOpacity
              onPress={() => {
                if (selNoteIds.length === sortedNotes.length) setSelNoteIds([]);
                else setSelNoteIds(sortedNotes.map(n => n.id));
              }}
              style={{ padding: 4 }}
              hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}
            >
              <IconDotsHorizontal size={22} color={C.text2} />
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <Animated.View
          style={[
            S.evernoteDockWrap,
            {
              backgroundColor: C.dockBg,
              borderColor: C.dockBorder,
              transform: [{ translateY: dockTranslateY }],
              opacity: dockOpacity,
            },
          ]}
          pointerEvents={isDockHidden.current ? 'none' : 'auto'}
        >
          {([
            { key: 'notes',     label: TX.notes,                    icon: (col: string) => <IconDoc size={20} color={col} strokeWidth={1.9} /> },
            { key: 'folders',   label: TX.folders || 'Notebooks',   icon: (col: string) => <IconNotebook size={20} color={col} strokeWidth={1.9} /> },
            { key: 'more',      label: TX.more || 'More',           icon: (col: string) => <IconDotsHorizontal size={20} color={col} /> },
          ] as const).map(({ key, label, icon }) => {
            const isActive = tab === key;
            const tint = isActive ? C.dockActiveTint : C.dockInactiveTint;
            return (
              <TouchableOpacity
                key={key}
                style={[
                  S.evernoteDockItem,
                  isActive && [S.evernoteDockItemActive, { backgroundColor: C.dockActiveBg }],
                ]}
                onPress={() => {
                  if (key === 'more') {
                    hapticSelection();
                    openSidebar();
                  } else {
                    selectTab(key as any);
                  }
                }}
                activeOpacity={0.7}
              >
                <View style={S.evernoteDockIcon}>
                  {icon(tint)}
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    S.evernoteDockTxt,
                    { color: tint, fontFamily: HV_FONT, fontWeight: isActive ? '700' : '500' },
                  ]}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </Animated.View>
      )}

      {/* ══ NEW FOLDER / TAG MODAL ═══════════════════════════════════════════ */}
      <Modal
        visible={newFolderModal}
        transparent
        animationType="fade"
        onRequestClose={() => setNewFolderModal(false)}
      >
        <TouchableOpacity
          style={S.datePickerOverlay}
          activeOpacity={1}
          onPress={() => setNewFolderModal(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ width: '100%', alignItems: 'center' }}
          >
            <TouchableOpacity
              activeOpacity={1}
              style={[S.newFolderCard, { backgroundColor: C.surface, borderColor: C.border }]}
              onPress={e => e.stopPropagation()}
            >
              <Text style={[S.newFolderTitle, { color: C.text, fontFamily: HV_FONT }]}>
                {TX.newFolder}
              </Text>
              <TextInput
                style={[S.newFolderInput, { backgroundColor: C.card, borderColor: C.border, color: C.text, fontFamily: HV_FONT }]}
                placeholder={TX.newFolderPh}
                placeholderTextColor={C.text3}
                value={newFolderName}
                onChangeText={setNewFolderName}
                autoFocus
                onSubmitEditing={handleAddFolder}
                returnKeyType="done"
              />
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                <TouchableOpacity
                  style={[S.newFolderBtn, { borderColor: C.border }]}
                  onPress={() => { setNewFolderName(''); setNewFolderModal(false); }}
                >
                  <Text style={{ color: C.text2, fontFamily: HV_FONT, fontWeight: '600' }}>
                    {TX.cancel}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[S.newFolderBtn, { backgroundColor: C.primary, borderColor: C.primary }]}
                  onPress={handleAddFolder}
                >
                  <Text style={{ color: '#FFF', fontFamily: HV_FONT, fontWeight: '700' }}>
                    {TX.addFolderBtn}
                  </Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </KeyboardAvoidingView>
        </TouchableOpacity>
      </Modal>

      {/* ══ BULK TAG MODAL FOR SELECTED NOTES ═══════════════════════════════ */}
      <Modal
        visible={bulkTagModal}
        transparent
        animationType="fade"
        onRequestClose={() => setBulkTagModal(false)}
      >
        <TouchableOpacity
          style={S.datePickerOverlay}
          activeOpacity={1}
          onPress={() => setBulkTagModal(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ width: '100%', alignItems: 'center' }}
          >
            <TouchableOpacity
              activeOpacity={1}
              style={[S.newFolderCard, { backgroundColor: C.surface, borderColor: C.border }]}
              onPress={e => e.stopPropagation()}
            >
              <Text style={[S.newFolderTitle, { color: C.text, fontFamily: HV_FONT }]}>
                {lang === 'uz' ? 'Teg biriktirish' : 'Add Tag'}
              </Text>

              {/* Available tags suggestions */}
              {allAvailableTags.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  {allAvailableTags.map(tag => (
                    <TouchableOpacity
                      key={tag}
                      style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.border }}
                      onPress={() => handleBulkAddTag(tag)}
                    >
                      <Text style={{ color: C.text, fontSize: 12, fontFamily: HV_FONT, fontWeight: '600' }}>#{tag}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <TextInput
                style={[S.newFolderInput, { backgroundColor: C.card, borderColor: C.border, color: C.text, fontFamily: HV_FONT }]}
                placeholder={TX.newFolderPh || 'Teg nomi...'}
                placeholderTextColor={C.text3}
                value={bulkTagInput}
                onChangeText={setBulkTagInput}
                autoFocus={allAvailableTags.length === 0}
                onSubmitEditing={() => handleBulkAddTag(bulkTagInput)}
                returnKeyType="done"
              />
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                <TouchableOpacity
                  style={[S.newFolderBtn, { borderColor: C.border }]}
                  onPress={() => { setBulkTagInput(''); setBulkTagModal(false); }}
                >
                  <Text style={{ color: C.text2, fontFamily: HV_FONT, fontWeight: '600' }}>
                    {TX.cancel}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[S.newFolderBtn, { backgroundColor: C.primary, borderColor: C.primary }]}
                  onPress={() => handleBulkAddTag(bulkTagInput)}
                >
                  <Text style={{ color: '#FFF', fontFamily: HV_FONT, fontWeight: '700' }}>
                    {TX.save || 'Saqlash'}
                  </Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </KeyboardAvoidingView>
        </TouchableOpacity>
      </Modal>

      {/* ══ SORT OPTIONS DROPDOWN MODAL ═════════════════════════════════════ */}
      <Modal
        visible={sortMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSortMenuOpen(false)}
      >
        <TouchableOpacity
          style={S.menuBackdrop}
          activeOpacity={1}
          onPress={() => setSortMenuOpen(false)}
        >
          <View style={[S.sortDropdownMenu, { backgroundColor: C.card, borderColor: C.border }]}>
            <Text style={[S.sortDropdownTitle, { color: C.text3, fontFamily: HV_FONT }]}>
              {lang === 'uz' ? 'SARALASH' : 'SORT BY'}
            </Text>
            {([
              { key: 'updated', label: TX.sortUpdated },
              { key: 'created', label: TX.sortCreated },
              { key: 'alpha',   label: TX.sortAlpha },
            ] as const).map(opt => {
              const active = sortBy === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[S.sortDropdownItem, active && { backgroundColor: theme === 'dark' ? '#27272A' : '#F3F4F6' }]}
                  onPress={() => selectSortBy(opt.key)}
                  activeOpacity={0.7}
                >
                  <Text style={[S.sortDropdownItemTxt, { color: active ? C.text : C.text2, fontFamily: HV_FONT, fontWeight: active ? '700' : '500' }]}>
                    {opt.label}
                  </Text>
                  {active && <Text style={{ color: C.text, fontSize: 15, fontWeight: '800' }}>✓</Text>}
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ══ CARD QUICK ACTION BOTTOM SHEET (•••) ════════════════════════════ */}
      <Modal
        visible={!!cardMenuNote}
        transparent
        animationType="fade"
        onRequestClose={() => setCardMenuNote(null)}
      >
        <TouchableOpacity
          style={S.cardSheetOverlay}
          activeOpacity={1}
          onPress={() => setCardMenuNote(null)}
        >
          {cardMenuNote && (
            <TouchableOpacity
              activeOpacity={1}
              style={[S.cardSheetBox, { backgroundColor: C.surface, borderColor: C.border }]}
              onPress={e => e.stopPropagation()}
            >
              <View style={[S.cardSheetHdr, { borderBottomColor: C.border }]}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text style={[S.cardSheetTitle, { color: C.text, fontFamily: HV_FONT }]} numberOfLines={1}>
                    {cardMenuNote.title.trim() || TX.untitledNote || 'Untitled note'}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: C.text3, fontFamily: HV_FONT, marginTop: 2 }}>
                    {formatEvernoteDate(cardMenuNote.updated_at || cardMenuNote.created_at, lang)}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setCardMenuNote(null)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={{ padding: 4 }}
                >
                  <Text style={{ fontSize: 16, color: C.text3, fontWeight: '700' }}>✕</Text>
                </TouchableOpacity>
              </View>

              {/* 1. Pin / Unpin */}
              <TouchableOpacity
                style={S.cardSheetItem}
                activeOpacity={0.7}
                onPress={() => {
                  const target = cardMenuNote;
                  setCardMenuNote(null);
                  togglePin(target);
                }}
              >
                <IconStar
                  size={19}
                  color={cardMenuNote.is_pinned ? '#F59E0B' : C.text2}
                  fill={cardMenuNote.is_pinned ? '#F59E0B' : 'none'}
                />
                <Text style={[S.cardSheetItemTxt, { color: C.text, fontFamily: HV_FONT }]}>
                  {cardMenuNote.is_pinned
                    ? (lang === 'uz' ? 'Qadashdan olish' : 'Unpin note')
                    : (lang === 'uz' ? 'Tepaga qadash' : 'Pin to top')}
                </Text>
              </TouchableOpacity>

              {/* 2. Lock / Unlock */}
              <TouchableOpacity
                style={S.cardSheetItem}
                activeOpacity={0.7}
                onPress={() => {
                  const target = cardMenuNote;
                  setCardMenuNote(null);
                  toggleNoteLock(target);
                }}
              >
                {cardMenuNote.is_locked ? (
                  <IconUnlock size={19} color={C.primary} />
                ) : (
                  <IconLock size={19} color={C.text2} />
                )}
                <Text style={[S.cardSheetItemTxt, { color: C.text, fontFamily: HV_FONT }]}>
                  {cardMenuNote.is_locked
                    ? (lang === 'uz' ? 'Qulfni ochish' : 'Unlock note')
                    : (lang === 'uz' ? 'Maxfiylashtirish' : 'Lock note')}
                </Text>
              </TouchableOpacity>

              {/* 3. Duplicate */}
              <TouchableOpacity
                style={S.cardSheetItem}
                activeOpacity={0.7}
                onPress={() => {
                  const target = cardMenuNote;
                  setCardMenuNote(null);
                  duplicateNote({
                    title: target.title ? `${target.title} (${lang === 'uz' ? 'nusxa' : 'copy'})` : (lang === 'uz' ? 'Nusxa qayd' : 'Copied note'),
                    content: target.content || '',
                    tags: target.tags || '',
                    reminder_date: target.reminder_date || '',
                    color: target.color || 'default',
                  });
                }}
              >
                <IconDuplicate size={19} color={C.text2} />
                <Text style={[S.cardSheetItemTxt, { color: C.text, fontFamily: HV_FONT }]}>
                  {lang === 'uz' ? 'Nusxasini yaratish' : 'Duplicate note'}
                </Text>
              </TouchableOpacity>

              {/* 4. Share */}
              {!cardMenuNote.is_locked && (
                <TouchableOpacity
                  style={S.cardSheetItem}
                  activeOpacity={0.7}
                  onPress={() => {
                    const target = cardMenuNote;
                    setCardMenuNote(null);
                    shareSingleNote(target);
                  }}
                >
                  <IconShare size={19} color={C.text2} />
                  <Text style={[S.cardSheetItemTxt, { color: C.text, fontFamily: HV_FONT }]}>
                    {TX.share}
                  </Text>
                </TouchableOpacity>
              )}

              {/* 5. Select mode */}
              <TouchableOpacity
                style={S.cardSheetItem}
                activeOpacity={0.7}
                onPress={() => {
                  const targetId = cardMenuNote.id;
                  setCardMenuNote(null);
                  setNoteSelectMode(true);
                  setSelNoteIds([targetId]);
                }}
              >
                <IconCheckList size={19} color={C.text2} />
                <Text style={[S.cardSheetItemTxt, { color: C.text, fontFamily: HV_FONT }]}>
                  {lang === 'uz' ? 'Tanlash rejimiga o\'tish' : 'Select notes'}
                </Text>
              </TouchableOpacity>

              <View style={[S.cardSheetDivider, { backgroundColor: C.border }]} />

              {/* 6. Move to Trash */}
              <TouchableOpacity
                style={S.cardSheetItem}
                activeOpacity={0.7}
                onPress={() => {
                  const targetId = cardMenuNote.id;
                  setCardMenuNote(null);
                  moveToTrash(targetId);
                }}
              >
                <IconTrash size={19} color={C.danger} />
                <Text style={[S.cardSheetItemTxt, { color: C.danger, fontFamily: HV_FONT }]}>
                  {lang === 'uz' ? 'Chiqindilar qutisiga o\'tkazish' : 'Move to Trash'}
                </Text>
              </TouchableOpacity>
            </TouchableOpacity>
          )}
        </TouchableOpacity>
      </Modal>

      {/* ══ NOTE EDITOR MODAL (Separate, Ultra-fast Component) ══════════════ */}
      <NoteEditorModal
        visible={isEditorOpen}
        note={activeNote}
        onSave={handleSaveNote}
        onClose={() => setIsEditorOpen(false)}
        onDelete={moveToTrash}
        onDuplicate={duplicateNote}
        C={C}
        TX={TX}
        lang={lang}
        theme={theme}
      />

      {/* ══ SETTINGS MODAL ═════════════════════════════════════════════════ */}
      <Modal visible={settOpen} animationType="slide" onRequestClose={closeSettings}>
        <SafeAreaProvider style={{ backgroundColor: C.bg }}>
          <StatusBar
            barStyle={C.status}
            {...(Platform.OS === 'android' ? { backgroundColor: C.bg, translucent: false } : {})}
          />
          <SafeAreaView edges={['top', 'bottom']} style={[S.modalContainer, { backgroundColor: C.bg }]}>
          <View style={[S.modalHdr, { borderBottomColor: C.border }]}>
            <TouchableOpacity onPress={closeSettings} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={S.modalBackBtn}>
              <IconChevronLeft size={22} color={C.text} strokeWidth={2.2} />
            </TouchableOpacity>
            <Text style={[S.settTitle, { color: C.text, fontFamily: HV_FONT }]}>{TX.settings}</Text>
            <View style={{ width: 36 }} />
          </View>

          <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
            {/* Theme */}
            <Text style={[S.settGroup, { color: C.text3, fontFamily: HV_FONT }]}>{TX.theme.toUpperCase()}</Text>
            <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border }]}>
              <View style={S.settRow}>
                <View>
                  <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{TX.darkMode}</Text>
                  <Text style={[S.settDesc, { color: C.text3, fontFamily: HV_FONT }]}>
                    {theme === 'dark' ? TX.enabled : TX.disabled}
                  </Text>
                </View>
                <Switch
                  value={theme === 'dark'}
                  onValueChange={v => changeTheme(v ? 'dark' : 'light')}
                  trackColor={{ false: theme === 'dark' ? '#3A3A3A' : '#D1D5DB', true: C.primary }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>

            {/* Language */}
            <Text style={[S.settGroup, { color: C.text3, fontFamily: HV_FONT, marginTop: 4 }]}>{TX.language.toUpperCase()}</Text>
            <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border }]}>
              {(['uz', 'en'] as const).map((l, idx) => (
                <React.Fragment key={l}>
                  {idx > 0 && <View style={[S.settDiv, { backgroundColor: C.border }]} />}
                  <TouchableOpacity style={S.settRow} onPress={() => changeLang(l)}>
                    <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>
                      {l === 'uz' ? "O'zbek" : 'English'}
                    </Text>
                    <View style={[S.langBtn, { borderColor: lang === l ? C.primary : C.border2, backgroundColor: lang === l ? C.primary : 'transparent' }]}>
                      <Text style={[S.langBtnTxt, { color: lang === l ? '#FFF' : C.text2, fontFamily: HV_FONT }]}>
                        {l.toUpperCase()}
                      </Text>
                    </View>
                  </TouchableOpacity>
                </React.Fragment>
              ))}
            </View>

            {/* Security & App Lock */}
            <Text style={[S.settGroup, { color: C.text3, fontFamily: HV_FONT, marginTop: 4 }]}>
              {TX.security.toUpperCase()}
            </Text>
            <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border }]}>
              {/* App Lock Toggle */}
              <View style={S.settRow}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{TX.appLock}</Text>
                  <Text style={[S.settDesc, { color: C.text3, fontFamily: HV_FONT }]}>
                    {appLockEnabled ? TX.enabled : TX.disabled} • {TX.appLockDesc}
                  </Text>
                </View>
                <Switch
                  value={appLockEnabled}
                  onValueChange={async (val) => {
                    if (val) {
                      setPinModalMode('setup');
                    } else {
                      setPinModalMode('verify');
                    }
                  }}
                  trackColor={{ false: theme === 'dark' ? '#3A3A3A' : '#D1D5DB', true: C.primary }}
                  thumbColor="#FFFFFF"
                />
              </View>

              {appLockEnabled && (
                <>
                  <View style={[S.settDiv, { backgroundColor: C.border }]} />
                  <TouchableOpacity
                    style={S.settRow}
                    onPress={() => setPinModalMode('change')}
                    activeOpacity={0.7}
                  >
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{TX.changePin}</Text>
                      <Text style={[S.settDesc, { color: C.text3, fontFamily: HV_FONT }]}>
                        {TX.changePinDesc}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 18, color: C.text3 }}>›</Text>
                  </TouchableOpacity>

                  {hasBioHardware && (
                    <>
                      <View style={[S.settDiv, { backgroundColor: C.border }]} />
                      <View style={S.settRow}>
                        <View style={{ flex: 1, marginRight: 8 }}>
                          <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{TX.biometrics}</Text>
                          <Text style={[S.settDesc, { color: C.text3, fontFamily: HV_FONT }]}>
                            {TX.biometricsDesc}
                          </Text>
                        </View>
                        <Switch
                          value={biometricsEnabled}
                          onValueChange={async (val) => {
                            setBiometricsEnabled(val);
                            await SecurityService.setBiometricsEnabled(val);
                          }}
                          trackColor={{ false: theme === 'dark' ? '#3A3A3A' : '#D1D5DB', true: C.primary }}
                          thumbColor="#FFFFFF"
                        />
                      </View>
                    </>
                  )}
                </>
              )}
            </View>

            {/* Step 2: Backup & Export */}
            <Text style={[S.settGroup, { color: C.text3, fontFamily: HV_FONT, marginTop: 4 }]}>
              {TX.backup.toUpperCase()}
            </Text>
            <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border }]}>
              <TouchableOpacity style={S.settRow} onPress={exportAllBackupJson} activeOpacity={0.7}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{TX.backupAllJson}</Text>
                  <Text style={[S.settDesc, { color: C.text3, fontFamily: HV_FONT }]}>
                    {notes.length} {TX.records} • {tasks.length} {TX.plans}
                  </Text>
                </View>
                <View style={[S.langBtn, { borderColor: C.primary, backgroundColor: C.primarySubtle }]}>
                  <Text style={[S.langBtnTxt, { color: C.primary, fontFamily: HV_FONT }]}>JSON</Text>
                </View>
              </TouchableOpacity>

              <View style={[S.settDiv, { backgroundColor: C.border }]} />

              <TouchableOpacity style={S.settRow} onPress={importBackupJson} activeOpacity={0.7}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{TX.restoreBackupJson}</Text>
                  <Text style={[S.settDesc, { color: C.text3, fontFamily: HV_FONT }]}>
                    {TX.restoreDesc}
                  </Text>
                </View>
                <View style={[S.langBtn, { borderColor: C.primary, backgroundColor: C.primarySubtle }]}>
                  <Text style={[S.langBtnTxt, { color: C.primary, fontFamily: HV_FONT }]}>IMPORT</Text>
                </View>
              </TouchableOpacity>

              <View style={[S.settDiv, { backgroundColor: C.border }]} />

              <TouchableOpacity style={S.settRow} onPress={exportAllNotesTxt} activeOpacity={0.7}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{TX.exportAllTxt}</Text>
                  <Text style={[S.settDesc, { color: C.text3, fontFamily: HV_FONT }]}>
                    {TX.backupDesc}
                  </Text>
                </View>
                <View style={[S.langBtn, { borderColor: C.border2, backgroundColor: 'transparent' }]}>
                  <Text style={[S.langBtnTxt, { color: C.text2, fontFamily: HV_FONT }]}>TXT</Text>
                </View>
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 11.5, lineHeight: 16.5, color: C.text3, paddingHorizontal: 4, marginTop: -4, fontFamily: HV_FONT }}>
              {TX.backupMediaHint}
            </Text>

            {/* About & Support */}
            <Text style={[S.settGroup, { color: C.text3, fontFamily: HV_FONT, marginTop: 4 }]}>{TX.about.toUpperCase()}</Text>
            <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border }]}>
              {[
                { key: 'support' as const, label: TX.support },
                { key: 'privacy' as const, label: TX.privacy },
              ].map((item, idx, arr) => (
                <React.Fragment key={item.key}>
                  <TouchableOpacity
                    style={S.settRow}
                    activeOpacity={0.7}
                    onPress={() => {
                      infoFromSettingsRef.current = true;
                      setSettOpen(false);
                      setInfoModal(item.key);
                    }}
                  >
                    <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT }]}>{item.label}</Text>
                    <IconChevronRight size={16} color={C.text3} strokeWidth={2} />
                  </TouchableOpacity>
                  {idx < arr.length - 1 && <View style={[S.settDiv, { backgroundColor: C.border }]} />}
                </React.Fragment>
              ))}
            </View>

            <View style={S.settingsFooter}>
              <Image
                source={require('./assets/notely-small.png')}
                style={{ width: 22, height: 22, marginBottom: 4 }}
                resizeMode="contain"
              />
              <Text
                key={fontsLoaded ? 'sett-brand-loaded' : 'sett-brand-init'}
                numberOfLines={1}
                style={[
                  S.settingsFooterTitle,
                  {
                    color: C.text,
                    fontFamily: fontsLoaded ? 'PlusJakartaSans_700Bold' : undefined,
                    fontWeight: fontsLoaded ? undefined : '700',
                    includeFontPadding: false,
                    paddingHorizontal: 4,
                  },
                ]}
              >
                Notely
              </Text>
              <Text style={[S.versionTxt, { color: C.text3, fontFamily: HV_FONT }]}>v1.7.0 • Evernote Edition</Text>
            </View>
          </ScrollView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>

      {/* ══ TRASH MODAL ════════════════════════════════════════════════════ */}
      <Modal visible={trashOpen} animationType="slide" onRequestClose={closeTrash}>
        <SafeAreaProvider style={{ backgroundColor: C.bg }}>
          <StatusBar
            barStyle={C.status}
            {...(Platform.OS === 'android' ? { backgroundColor: C.bg, translucent: false } : {})}
          />
          <SafeAreaView edges={['top', 'bottom']} style={[S.modalContainer, { backgroundColor: C.bg }]}>
          <View style={[S.modalHdr, { borderBottomColor: C.border }]}>
            <TouchableOpacity onPress={closeTrash} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={S.modalBackBtn}>
              <IconChevronLeft size={22} color={C.text} strokeWidth={2.2} />
            </TouchableOpacity>
            <Text style={[S.settTitle, { color: C.text, fontFamily: HV_FONT }]}>
              {TX.trash} ({trashNotes.length})
            </Text>
            {trashNotes.length > 0 ? (
              <TouchableOpacity onPress={emptyTrash}>
                <Text style={{ color: C.danger, fontWeight: '700', fontSize: 13, fontFamily: HV_FONT }}>
                  {TX.emptyTrash}
                </Text>
              </TouchableOpacity>
            ) : <View style={{ width: 36 }} />}
          </View>

          {trashNotes.length === 0 ? (
            <View style={S.empty}>
              <View style={{ marginBottom: 12 }}>
                <IconEmptyNotes size={60} color={C.text3} accent={C.primary} />
              </View>
              <Text style={[S.emptyT, { color: C.text2, fontFamily: HV_FONT }]}>{TX.trashEmpty}</Text>
              <Text style={[S.emptyD, { color: C.text3, fontFamily: HV_FONT }]}>{TX.trashDesc}</Text>
            </View>
          ) : (
            <FlatList
              data={trashNotes}
              keyExtractor={n => n.id.toString()}
              contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 60 }}
              renderItem={({ item: n }) => (
                <View style={[S.trashCard, { backgroundColor: C.card, borderColor: C.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[S.cardTitle, { color: C.text, fontFamily: HV_FONT }]} numberOfLines={1}>
                      {n.title || TX.untitledNote}
                    </Text>
                    <Text style={[S.cardPrev, { color: C.text2 }]} numberOfLines={2}>
                      {htmlToPlainText(stripMediaMarkers(n.content || '')).trim() || '—'}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
                    <TouchableOpacity
                      onPress={() => restoreNote(n.id)}
                      style={[S.trashActionBtn, { backgroundColor: C.surface, borderColor: C.border }]}
                    >
                      <Text style={{ fontSize: 12, color: C.primary, fontWeight: '700', fontFamily: HV_FONT }}>
                        {TX.restore}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => permDeleteNote(n.id)}
                      style={[S.trashActionBtn, { backgroundColor: theme === 'dark' ? '#2A1414' : '#FEE2E2', borderColor: C.danger }]}
                    >
                      <Text style={{ fontSize: 12, color: C.danger, fontWeight: '700', fontFamily: HV_FONT }}>
                        {TX.permDelete}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            />
          )}
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>

      {/* ══ SIDEBAR (Hardware accelerated 60/120fps Smooth Slide) ═════════ */}
      {sideMounted && (
        <View style={StyleSheet.absoluteFill}>
          <Animated.View
            style={[
              S.backdrop,
              {
                opacity: sideAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, 1],
                }),
              },
            ]}
          >
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={closeSidebar}
            />
          </Animated.View>
          <Animated.View
            style={[
              S.sidePanel,
              {
                backgroundColor: C.surface,
                borderRightColor: C.border,
                paddingTop: STATUSBAR_TOP,
                transform: [
                  {
                    translateX: sideAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-290, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <View style={{ flex: 1 }}>
              <View style={[S.sideBrand, { borderBottomColor: C.border }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                  <Image
                    source={require('./assets/notely-mark.png')}
                    style={{ width: 28, height: 28 }}
                    resizeMode="contain"
                  />
                  <Text
                    key={fontsLoaded ? 'side-brand-loaded' : 'side-brand-init'}
                    numberOfLines={1}
                    style={[
                      S.sideBrandTxt,
                      {
                        color: C.text,
                        fontFamily: fontsLoaded ? 'PlusJakartaSans_800ExtraBold' : undefined,
                        fontWeight: fontsLoaded ? undefined : '800',
                        includeFontPadding: false,
                        paddingRight: 4,
                      },
                    ]}
                  >
                    Notely
                  </Text>
                </View>
                <Text style={[S.sideBrandSub, { color: C.text3, fontFamily: HV_FONT }]}>
                  {lang === 'uz' ? 'Shaxsiy oflayn daftar' : 'Private offline notebook'}
                </Text>
              </View>

              {/* Sidebar Statistics Card */}
              <View style={[S.sideStatCard, { backgroundColor: C.card, borderColor: C.border }]}>
                <View style={S.sideStatRow}>
                  <View style={S.sideStatItem}>
                    <Text style={[S.sideStatVal, { color: C.primary, fontFamily: HV_FONT }]}>{notes.length}</Text>
                    <Text style={[S.sideStatLbl, { color: C.text3, fontFamily: HV_FONT }]}>{TX.records}</Text>
                  </View>
                  <View style={[S.sideStatDivider, { backgroundColor: C.border }]} />
                  <View style={S.sideStatItem}>
                    <Text style={[S.sideStatVal, { color: C.text, fontFamily: HV_FONT }]}>{totalWords}</Text>
                    <Text style={[S.sideStatLbl, { color: C.text3, fontFamily: HV_FONT }]}>{TX.words}</Text>
                  </View>
                </View>
              </View>

              <View style={{ paddingVertical: 8 }}>
                {([
                  { key: 'notes',    label: TX.notes,    icon: (col: string) => <IconDoc size={19} color={col} /> },
                  { key: 'folders',  label: TX.folders,  icon: (col: string) => <IconFolder size={19} color={col} /> },
                ] as const).map(({ key, label, icon }) => {
                  const isSel = tab === key;
                  const itemColor = isSel ? C.text : C.text2;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[S.sideItem, isSel && { backgroundColor: theme === 'dark' ? '#222226' : '#EFEFF4' }]}
                      onPress={() => { hapticSelection(); animateLayout(); setTab(key); closeSidebar(); }}
                    >
                      <View style={{ width: 28, alignItems: 'center', marginLeft: 12, marginRight: 10 }}>
                        {icon(itemColor)}
                      </View>
                      <Text style={[S.sideItemTxt, { color: itemColor, fontFamily: HV_FONT, fontWeight: isSel ? '700' : '500' }]}>
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={[S.sideDivider, { backgroundColor: C.border }]} />

              <View style={{ paddingVertical: 8 }}>
                <TouchableOpacity
                  style={S.sideItem}
                  onPress={() => { hapticSelection(); setTrashOpen(true); }}
                >
                  <View style={{ width: 28, alignItems: 'center', marginLeft: 12, marginRight: 10 }}>
                    <IconTrash size={19} color={C.text3} />
                  </View>
                  <Text style={[S.sideItemTxt, { color: C.text2, fontFamily: HV_FONT, flex: 1 }]}>
                    {TX.trash}
                  </Text>
                </TouchableOpacity>

                {[
                  { label: TX.settings, icon: <IconBook size={19} color={C.text3} />, action: () => { setSettOpen(true); } },
                  {
                    label: TX.support,
                    icon: <IconChat size={19} color={C.text3} />,
                    action: () => {
                      infoFromSettingsRef.current = false;
                      closeSidebar();
                      setInfoModal('support');
                    },
                  },
                  {
                    label: TX.privacy,
                    icon: <IconLock size={19} color={C.text3} />,
                    action: () => {
                      infoFromSettingsRef.current = false;
                      closeSidebar();
                      setInfoModal('privacy');
                    },
                  },
                ].map(({ label, icon, action }) => (
                  <TouchableOpacity key={label} style={S.sideItem} onPress={action}>
                    <View style={{ width: 28, alignItems: 'center', marginLeft: 12, marginRight: 10 }}>
                      {icon}
                    </View>
                    <Text style={[S.sideItemTxt, { color: C.text2, fontFamily: HV_FONT }]}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Step 3: Collapsible Sidebar Tags (Below Privacy, Closed by default) */}
              {allAvailableTags.length > 0 && (
                <>
                  <View style={[S.sideDivider, { backgroundColor: C.border }]} />
                  <TouchableOpacity
                    style={[S.sideItem, { justifyContent: 'space-between' }]}
                    onPress={() => setTagsExpanded(e => !e)}
                    activeOpacity={0.7}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <View style={{ width: 28, alignItems: 'center', marginLeft: 12, marginRight: 10 }}>
                        <Text style={{ fontSize: 16, color: C.text3, fontWeight: '700' }}>#</Text>
                      </View>
                      <Text style={[S.sideItemTxt, { color: C.text2, fontFamily: HV_FONT }]}>
                        {TX.tags}
                      </Text>
                    </View>
                    <View style={{ marginRight: 16 }}>
                      <IconChevron size={14} color={C.text3} strokeWidth={2} expanded={tagsExpanded} />
                    </View>
                  </TouchableOpacity>

                  {tagsExpanded && (
                    <ScrollView style={{ maxHeight: 180 }} showsVerticalScrollIndicator={false}>
                      {allAvailableTags.map(tag => {
                        const isSel = selectedTag.toLowerCase() === tag.toLowerCase();
                        const count = notes.filter(n =>
                          parseTags(n.tags).some(t => t.toLowerCase() === tag.toLowerCase()) ||
                          (notePlainTextMap[n.id] || '').toLowerCase().includes(`#${tag.toLowerCase()}`)
                        ).length;
                        return (
                          <TouchableOpacity
                            key={tag}
                            style={[S.sideItem, isSel && { backgroundColor: C.primarySubtle }, { paddingVertical: 9 }]}
                            onPress={() => {
                              setSelectedTag(tag);
                              setTab('notes');
                              closeSidebar();
                            }}
                          >
                            <View style={[S.sideAccent, { backgroundColor: isSel ? C.primary : 'transparent' }]} />
                            <Text style={[S.sideItemTxt, { color: isSel ? C.primary : C.text2, fontFamily: HV_FONT, flex: 1, fontSize: 13.5 }]}>
                              #{tag}
                            </Text>
                            <View style={[S.badgeCount, { backgroundColor: isSel ? C.primary : C.card, marginRight: 16 }]}>
                              <Text style={[S.badgeCountTxt, { color: isSel ? '#FFF' : C.text3 }]}>{count}</Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  )}
                </>
              )}

              <View style={{ flex: 1 }} />

              <TouchableOpacity
                style={[S.sideTheme, { borderTopColor: C.border }]}
                onPress={() => changeTheme(theme === 'dark' ? 'light' : 'dark')}
                activeOpacity={0.7}
              >
                <View style={[S.themeIconBox, { borderColor: C.border2, backgroundColor: C.card }]}>
                  <Text style={[S.themeGlyph, { color: C.text }]}>
                    {theme === 'dark' ? '☼' : '☾'}
                  </Text>
                </View>
                <Text style={[S.sideThemeTxt, { color: C.text2, fontFamily: HV_FONT }]}>
                  {theme === 'dark' ? TX.lightMode : TX.darkMode}
                </Text>
              </TouchableOpacity>
            </View>
          </Animated.View>
        </View>
      )}

      {/* Global Toast Notification */}
      <ToastNotification message={toastMsg} visible={toastVis} />

      {/* ══ PIN PAD MODAL (Setup / Verify / Change) ═══════════════════════ */}
      <PinPadModal
        visible={pinModalMode !== null}
        mode={pinModalMode || 'verify'}
        theme={theme}
        lang={lang}
        allowBiometrics={pinModalMode === 'verify'}
        onForgotPin={() => {
          setPinModalMode('change');
        }}
        onSuccess={async () => {
          if (pinModalMode === 'setup') {
            setAppLockEnabled(true);
            appLockEnabledRef.current = true;
            if (pendingLockAfterPinSetup) {
              const target = pendingLockAfterPinSetup;
              setPendingLockAfterPinSetup(null);
              try {
                db.runSync('UPDATE notes SET is_locked=1 WHERE id=?', [target.id]);
                loadNotes();
              } catch (e) { console.error(e); }
            }
            setPinModalMode(null);
            showToast(lang === 'uz' ? "PIN-kod muvaffaqiyatli o'rnatildi" : 'PIN set successfully');
          } else if (pinModalMode === 'change') {
            setPinModalMode(null);
            showToast(lang === 'uz' ? "PIN-kod muvaffaqiyatli o'zgartirildi" : 'PIN changed successfully');
          } else if (pinModalMode === 'verify') {
            if (pendingUnlockNote) {
              const noteToOpen = pendingUnlockNote;
              setPendingUnlockNote(null);
              setPinModalMode(null);
              setActiveNote(noteToOpen);
              setIsEditorOpen(true);
            } else if (pendingToggleLockNote) {
              const target = pendingToggleLockNote;
              setPendingToggleLockNote(null);
              setPinModalMode(null);
              try {
                db.runSync('UPDATE notes SET is_locked=0 WHERE id=?', [target.id]);
                loadNotes();
                showToast(TX.unlockNote || (lang === 'uz' ? 'Qulf ochildi' : 'Unlocked'));
              } catch (e) { console.error(e); }
            } else {
              await SecurityService.removePin();
              setAppLockEnabled(false);
              setBiometricsEnabled(false);
              appLockEnabledRef.current = false;
              setPinModalMode(null);
              showToast(lang === 'uz' ? "Ilova qulfi o'chirildi" : 'App lock disabled');
            }
          }
        }}
        onCancel={() => {
          setPinModalMode(null);
          setPendingUnlockNote(null);
          setPendingToggleLockNote(null);
          setPendingLockAfterPinSetup(null);
        }}
      />

      {/* ══ FULLSCREEN APP LOCK SCREEN ══════════════════════════════════════ */}
      <AppLockScreen
        visible={isAppLocked}
        theme={theme}
        lang={lang}
        biometricsEnabled={biometricsEnabled && hasBioHardware}
        onUnlock={() => setIsAppLocked(false)}
        onResetPin={() => {
          setIsAppLocked(false);
          setPinModalMode('change');
        }}
      />
      {/* ══ SUPPORT & PRIVACY MODAL ═════════════════════════════════════════ */}
      <Modal
        visible={infoModal !== null}
        animationType="slide"
        onRequestClose={() => {
          setInfoModal(null);
          if (infoFromSettingsRef.current) {
            infoFromSettingsRef.current = false;
            setSettOpen(true);
          }
        }}
      >
        <SafeAreaProvider style={{ backgroundColor: C.bg }}>
          <StatusBar
            barStyle={C.status}
            {...(Platform.OS === 'android' ? { backgroundColor: C.bg, translucent: false } : {})}
          />
          <SafeAreaView edges={['top', 'bottom']} style={[S.modalContainer, { backgroundColor: C.bg }]}>
            <View style={[S.modalHdr, { borderBottomColor: C.border }]}>
              <TouchableOpacity
                onPress={() => {
                  setInfoModal(null);
                  if (infoFromSettingsRef.current) {
                    infoFromSettingsRef.current = false;
                    setSettOpen(true);
                  }
                }}
                style={S.modalBackBtn}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={{ fontSize: 22, color: C.text }}>←</Text>
              </TouchableOpacity>
              <Text style={[S.settTitle, { color: C.text, fontFamily: HV_FONT }]}>
                {infoModal === 'support' ? TX.support : TX.privacy}
              </Text>
              <View style={{ width: 34 }} />
            </View>

            <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 40 }}>
              {infoModal === 'support' ? (
                <>
                  <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border, padding: 16, gap: 10 }]}>
                    <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT, fontWeight: '700' }]}>
                      {lang === 'uz' ? '✍️ Boyitilgan Matn Muharriri' : '✍️ Rich Text Editor'}
                    </Text>
                    <Text style={[S.settDesc, { color: C.text2, fontFamily: HV_FONT, lineHeight: 20 }]}>
                      {lang === 'uz'
                        ? 'Qayd ichida B (Qalin), I (Qiyshiq), U (Tagiga chizilgan), S (Ustiga chizilgan), Sariq Marker, Sarlavhalar (H1/H2), Iqtibos, Kod, Ro\'yxatlar va bosiladigan Checkboxlardan foydalaning. Tx tugmasi barcha formatni tozalaydi.'
                        : 'Format notes using Bold, Italic, Underline, Strikethrough, Highlighter, Headings (H1/H2), Quotes, Code, Lists, and interactive Checkboxes. Use Tx to clear formatting.'}
                    </Text>
                  </View>

                  <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border, padding: 16, gap: 10 }]}>
                    <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT, fontWeight: '700' }]}>
                      {lang === 'uz' ? '🎙 Ovozli Qaydlar va Rasmlar' : '🎙 Voice Memos & Images'}
                    </Text>
                    <Text style={[S.settDesc, { color: C.text2, fontFamily: HV_FONT, lineHeight: 20 }]}>
                      {lang === 'uz'
                        ? 'Mikrofon orqali jonli ovoz yozing, kamera yoki galereyadan rasm biriktiring. Rasm ustiga bossangiz to\'liq ekranda kattalashtirib ko\'rishingiz mumkin.'
                        : 'Record voice memos directly inside notes or attach images from Camera/Gallery. Tap any image to view and zoom fullscreen.'}
                    </Text>
                  </View>

                  <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border, padding: 16, gap: 10 }]}>
                    <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT, fontWeight: '700' }]}>
                      {lang === 'uz' ? '💾 Zaxira Nusxa va Qulflash' : '💾 Backup & Security'}
                    </Text>
                    <Text style={[S.settDesc, { color: C.text2, fontFamily: HV_FONT, lineHeight: 20 }]}>
                      {lang === 'uz'
                        ? 'Sozlamalardan butun bazani .json faylga zaxiralab qo\'ying yoki istalgan payt tiklang. Muhim qaydlarni PIN-kod va barmoq izi bilan maxfiylashtiring.'
                        : 'Export your entire database as .json backup anytime and restore it easily. Protect private notes or the entire app with PIN and Biometrics.'}
                    </Text>
                  </View>
                </>
              ) : (
                <>
                  <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border, padding: 16, gap: 10 }]}>
                    <Text style={[S.settLbl, { color: C.primary, fontFamily: HV_FONT, fontWeight: '700' }]}>
                      {lang === 'uz' ? '🔒 100% Lokal va Xavfsiz Saqlash' : '🔒 100% Local & Private Storage'}
                    </Text>
                    <Text style={[S.settDesc, { color: C.text2, fontFamily: HV_FONT, lineHeight: 20 }]}>
                      {lang === 'uz'
                        ? 'Notely ilovasi sizning barcha qaydlaringiz, rasmlaringiz va ovozli yozuvlaringizni faqat telefoningizning ichki xotirasida (SQLite) saqlaydi. Hech qanday tashqi serverga ma\'lumot yuborilmaydi.'
                        : 'Notely stores all your notes, images, and voice memos strictly on your device in local SQLite storage. No data is ever uploaded to external servers.'}
                    </Text>
                  </View>

                  <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border, padding: 16, gap: 10 }]}>
                    <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT, fontWeight: '700' }]}>
                      {lang === 'uz' ? '🛡 PIN-kod va Biometrik Himoya' : '🛡 PIN & Biometric Encryption'}
                    </Text>
                    <Text style={[S.settDesc, { color: C.text2, fontFamily: HV_FONT, lineHeight: 20 }]}>
                      {lang === 'uz'
                        ? 'O\'rnatilgan 4 xonali PIN-kod qurilmaning shifrlangan xavfsiz xotirasida (SecureStore) saqlanadi. Biometrik autentifikatsiya bevosita Android/iOS tizimi tomonidan tekshiriladi.'
                        : 'Your 4-digit PIN is stored inside the hardware-backed SecureStore. Biometric unlocks are handled natively by your device OS.'}
                    </Text>
                  </View>

                  <View style={[S.settCard, { backgroundColor: C.card, borderColor: C.border, padding: 16, gap: 10 }]}>
                    <Text style={[S.settLbl, { color: C.text, fontFamily: HV_FONT, fontWeight: '700' }]}>
                      {lang === 'uz' ? '🎙 Ruxsatlar (Mikrofon va Galereya)' : '🎙 Permissions Usage'}
                    </Text>
                    <Text style={[S.settDesc, { color: C.text2, fontFamily: HV_FONT, lineHeight: 20 }]}>
                      {lang === 'uz'
                        ? 'Mikrofon va Kamera/Galereya ruxsatlari faqat siz qayd ichiga ovozli xabar yoki rasm qo\'shmoqchi bo\'lganingizda ishlatiladi.'
                        : 'Microphone, Camera, and Media Library permissions are only used when you explicitly record audio or attach photos to your notes.'}
                    </Text>
                  </View>
                </>
              )}

              <View style={S.settingsFooter}>
                <Text style={[S.versionTxt, { color: C.text3, fontFamily: HV_FONT }]}>
                  Notely v1.7.0 • Evernote Edition
                </Text>
              </View>
            </ScrollView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </GestureHandlerRootView>
  );
}
