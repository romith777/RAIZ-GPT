import { useState, useRef, useEffect } from 'react';
import axios from 'axios';
import { Send, Plus, MessageSquare, Sun, Moon, User, Bot, Copy, Edit2, Check, ChevronLeft, ChevronRight, Square, Mic, LogOut, Sparkles, Settings, ChevronsUpDown, Trash2, Download, X, MoreHorizontal } from 'lucide-react';
import './index.css';
import LogoBlack from './assets/RAIZ_W.png';
import LogoWhite from './assets/RAIZ_B.png';
import AuthPage from './AuthPage';
import PlansPage from './PlansPage';
import SettingsPage from './SettingsPage';
import { getApiUrl, getApiHeaders, describeConnectionError } from './api';

const KNOWN_ROUTES = ['/', '/login', '/signup', '/plans', '/settings'];

function resolveRoute(pathname) {
  return KNOWN_ROUTES.includes(pathname) ? pathname : '/';
}

function getStoredUser() {
  try {
    const raw = localStorage.getItem('raiz_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getInitials(name) {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatPlanLabel(plan) {
  const clean = (plan || 'standard').toLowerCase();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function generateChatTitle(promptText) {
  const words = (promptText || '').trim().match(/[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*/g);
  if (!words || words.length === 0) return 'New chat';
  return words.slice(0, 3).join(' ');
}

function buildPathFromTree(nodesMap, leafId) {
  if (!nodesMap || !leafId) return [];
  const path = [];
  let currentId = leafId;
  const visited = new Set();
  while (currentId && nodesMap[currentId] && !visited.has(currentId)) {
    visited.add(currentId);
    path.unshift(nodesMap[currentId]);
    currentId = nodesMap[currentId].parentId;
  }
  return path;
}

function sanitizeFilename(title) {
  const clean = (title || 'raiz-chat')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'raiz-chat';
}

function formatChatAsPlainText(title, messages) {
  const header = [
    'RAIZ-GPT Chat Export',
    `Title: ${title || 'Conversation'}`,
    `Exported: ${new Date().toLocaleString()}`,
    '='.repeat(40)
  ].join('\n');

  const body = messages
    .map((msg) => {
      const speaker = msg.role === 'user'
        ? 'You'
        : `RAIZ${msg.timeTaken ? ` (${msg.timeTaken})` : ''}`;
      return `${speaker}:\n${msg.content || ''}`;
    })
    .join(`\n\n${'-'.repeat(40)}\n\n`);

  return `${header}\n\n${body}\n`;
}

function formatDuration(ms) {
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  if (minutes < 60) return `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

function App() {
  const [theme, setTheme] = useState('dark');
  const [route, setRoute] = useState(() => resolveRoute(window.location.pathname));
  const [user, setUser] = useState(getStoredUser);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 768 : true
  );
  const profileMenuRef = useRef(null);
  
  // Persistent Chats & Tree Structure: { id: { id, role, content, parentId, childrenIds, timeTaken } }
  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState(null);
  const [guestChatTitle, setGuestChatTitle] = useState('');
  const [nodes, setNodes] = useState({});
  const [activeLeafId, setActiveLeafId] = useState(null);

  const nodesRef = useRef({});
  const activeChatIdRef = useRef(null);
  activeChatIdRef.current = activeChatId;
  const chatTreesRef = useRef({});
  
  const [input, setInput] = useState('');
  const [activeGenerations, setActiveGenerations] = useState({});
  const activeGenerationsRef = useRef({});
  const [chatStatuses, setChatStatuses] = useState({});
  const [reloadingNodeId, setReloadingNodeId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [isListening, setIsListening] = useState(false);
  const [speechError, setSpeechError] = useState('');
  
  // Inline Editing & Chat Rename/Export
  const [editingNodeId, setEditingNodeId] = useState(null);
  const [editText, setEditText] = useState('');
  const [renamingChatId, setRenamingChatId] = useState(null);
  const [renameText, setRenameText] = useState('');
  const [savingRenameId, setSavingRenameId] = useState(null);
  const [exportingChatId, setExportingChatId] = useState(null);
  const [openChatMenu, setOpenChatMenu] = useState(null);
  const renameInputRef = useRef(null);
  
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const recognitionRef = useRef(null);
  const shouldListenRef = useRef(false);
  const committedTextRef = useRef('');
  const latestInterimRef = useRef('');
  const restartTimerRef = useRef(null);

  const SpeechRecognitionAPI = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition)
    : null;

  const joinSpeechText = (base, addition) => {
    const cleanAdd = addition.trim();
    if (!cleanAdd) return base;
    if (!base.trim()) return cleanAdd;
    return `${base.trimEnd()} ${cleanAdd}`;
  };

  const stopListening = () => {
    shouldListenRef.current = false;
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      recognitionRef.current.onresult = null;
      recognitionRef.current.onend = null;
      recognitionRef.current.onerror = null;
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore if already stopped
      }
      recognitionRef.current = null;
    }
    latestInterimRef.current = '';
    setIsListening(false);
  };

  const startRecognitionSession = () => {
    if (!SpeechRecognitionAPI || !shouldListenRef.current) return;

    const recognition = new SpeechRecognitionAPI();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || 'en-US';

    recognition.onresult = (event) => {
      let interimTranscript = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          committedTextRef.current = joinSpeechText(committedTextRef.current, transcript);
        } else {
          interimTranscript += transcript;
        }
      }

      latestInterimRef.current = interimTranscript;
      const combined = joinSpeechText(committedTextRef.current, interimTranscript);
      setInput(combined);
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setSpeechError('Microphone access denied. Please allow mic permission in your browser.');
        stopListening();
      } else if (event.error === 'audio-capture') {
        setSpeechError('No microphone detected.');
        stopListening();
      } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setSpeechError(`Voice input error: ${event.error}`);
      }
    };

    recognition.onend = () => {
      recognitionRef.current = null;

      if (latestInterimRef.current.trim()) {
        committedTextRef.current = joinSpeechText(committedTextRef.current, latestInterimRef.current);
        latestInterimRef.current = '';
        setInput(committedTextRef.current);
      }

      if (shouldListenRef.current) {
        restartTimerRef.current = setTimeout(() => {
          if (shouldListenRef.current) {
            startRecognitionSession();
          }
        }, 100);
      } else {
        setIsListening(false);
        inputRef.current?.focus();
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      stopListening();
      setSpeechError('Could not start microphone. Please try again.');
    }
  };

  const toggleListening = () => {
    if (!SpeechRecognitionAPI) {
      setSpeechError('Voice input is not supported in this browser. Try Chrome, Edge, or Safari.');
      return;
    }

    if (isListening || shouldListenRef.current) {
      stopListening();
      return;
    }

    setSpeechError('');
    committedTextRef.current = input.trim();
    latestInterimRef.current = '';
    shouldListenRef.current = true;
    setIsListening(true);
    startRecognitionSession();
  };

  useEffect(() => {
    const handlePopState = () => {
      setIsProfileMenuOpen(false);
      setRoute(resolveRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (renamingChatId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingChatId]);

  useEffect(() => {
    if (!openChatMenu) return;

    const handleOutside = (e) => {
      if (e.target.closest('.history-menu-popover') || e.target.closest('.history-menu-trigger')) {
        return;
      }
      setOpenChatMenu(null);
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        setOpenChatMenu(null);
      }
    };
    const handleClose = () => setOpenChatMenu(null);

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    window.addEventListener('resize', handleClose);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
      window.removeEventListener('resize', handleClose);
    };
  }, [openChatMenu]);

  useEffect(() => {
    if (!isProfileMenuOpen) return;

    const handleOutside = (e) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
        setIsProfileMenuOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        setIsProfileMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isProfileMenuOpen]);

  const getAuthHeaders = () => {
    const token = localStorage.getItem('raiz_token');
    if (!token) return null;
    return {
      Authorization: `Bearer ${token}`,
      'ngrok-skip-browser-warning': '69420'
    };
  };

  const fetchUserChats = async () => {
    const headers = getAuthHeaders();
    if (!headers) {
      setChats([]);
      return;
    }

    const apiUrl = getApiUrl();
    try {
      const res = await axios.get(`${apiUrl}/chats`, { headers });
      if (Array.isArray(res.data?.chats)) {
        setChats(res.data.chats);
      }
    } catch (err) {
      console.error('Error loading chats:', err);
    }
  };

  useEffect(() => {
    const token = localStorage.getItem('raiz_token');
    if (!token) return;

    const apiUrl = getApiUrl();
    axios
      .get(`${apiUrl}/auth/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'ngrok-skip-browser-warning': '69420'
        }
      })
      .then((res) => {
        if (res.data?.user) {
          setUser(res.data.user);
          localStorage.setItem('raiz_user', JSON.stringify(res.data.user));
          fetchUserChats();
        }
      })
      .catch((err) => {
        if (err.response?.status === 401 || err.response?.status === 404) {
          localStorage.removeItem('raiz_token');
          localStorage.removeItem('raiz_user');
          setUser(null);
          setChats([]);
        }
      });
  }, []);

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, []);

  const navigate = (nextPath) => {
    setIsProfileMenuOpen(false);
    setOpenChatMenu(null);
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      setIsSidebarOpen(false);
    }
    if (isListening || shouldListenRef.current) {
      stopListening();
    }
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoute(nextPath);
  };

  const handleUserUpdated = (updatedUser) => {
    localStorage.setItem('raiz_user', JSON.stringify(updatedUser));
    setUser(updatedUser);
  };

  const sendServerCancel = (payload) => {
    const apiUrl = getApiUrl();
    const headers = getAuthHeaders() || {};
    axios
      .post(`${apiUrl}/chat/cancel`, payload, {
        headers: { ...headers, 'ngrok-skip-browser-warning': '69420' }
      })
      .catch(() => {});
  };

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (Object.keys(activeGenerationsRef.current).length === 0) return;
      const apiUrl = getApiUrl();
      const token = localStorage.getItem('raiz_token');
      const headers = {
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': '69420',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      };
      try {
        fetch(`${apiUrl}/chat/cancel`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ all: true }),
          keepalive: true
        });
      } catch {
        // Ignore unload errors
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const abortAllGenerations = () => {
    const hasActive = Object.keys(activeGenerationsRef.current).length > 0;
    Object.values(activeGenerationsRef.current).forEach((entry) => {
      try {
        entry.abortController?.abort();
      } catch {
        // Ignore abort errors
      }
    });
    activeGenerationsRef.current = {};
    setActiveGenerations({});
    if (hasActive) {
      sendServerCancel({ all: true });
    }
  };

  const setChatStatus = (chatKey, status) => {
    setChatStatuses((prev) => {
      if (!status) {
        if (!prev[chatKey]) return prev;
        const next = { ...prev };
        delete next[chatKey];
        return next;
      }
      return { ...prev, [chatKey]: status };
    });
  };

  const handleAuthSuccess = (token, userData) => {
    abortAllGenerations();
    setChatStatuses({});
    chatTreesRef.current = {};
    localStorage.setItem('raiz_token', token);
    handleUserUpdated(userData);
    setActiveChatId(null);
    activeChatIdRef.current = null;
    nodesRef.current = {};
    setNodes({});
    setActiveLeafId(null);
    setGuestChatTitle('');
    fetchUserChats();
    navigate('/');
  };

  const handleLogout = () => {
    setIsProfileMenuOpen(false);
    abortAllGenerations();
    setChatStatuses({});
    chatTreesRef.current = {};
    localStorage.removeItem('raiz_token');
    localStorage.removeItem('raiz_user');
    setUser(null);
    setChats([]);
    setActiveChatId(null);
    activeChatIdRef.current = null;
    nodesRef.current = {};
    setNodes({});
    setActiveLeafId(null);
    setGuestChatTitle('');
    if (route === '/settings' || route === '/plans') {
      navigate('/');
    }
  };

  const currentChatKey = activeChatId || (user ? '__new__' : '__guest__');
  const maxConcurrentChats = (user?.plan || 'standard').toLowerCase() === 'max' ? 3 : 1;
  const activeGenKeys = Object.keys(activeGenerations);
  const isCurrentChatGenerating = Boolean(activeGenerations[currentChatKey]);
  const isBlockedByOtherChat = !isCurrentChatGenerating && activeGenKeys.length >= maxConcurrentChats;
  const firstActiveChatKey = activeGenKeys.find((k) => k !== currentChatKey) || null;

  const setChatGenerating = (chatKey, entry) => {
    const next = { ...activeGenerationsRef.current };
    if (entry) {
      next[chatKey] = entry;
    } else {
      delete next[chatKey];
    }
    activeGenerationsRef.current = next;
    setActiveGenerations(next);
  };

  const handleCancel = (chatKey = currentChatKey) => {
    const entry = activeGenerationsRef.current[chatKey];
    if (entry?.requestId) {
      sendServerCancel({ requestId: entry.requestId });
    }
    if (entry?.abortController) {
      entry.abortController.abort();
    }
  };

  const getActivePath = () => {
    const path = [];
    let currentId = activeLeafId;
    while (currentId && nodes[currentId]) {
      path.unshift(nodes[currentId]);
      currentId = nodes[currentId].parentId;
    }
    return path;
  };

  const currentPath = getActivePath();
  const isEmpty = currentPath.length === 0;

  const toggleTheme = () => setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  const toggleSidebar = () => {
    setOpenChatMenu(null);
    setIsProfileMenuOpen(false);
    setIsSidebarOpen(prev => !prev);
  };

  const scrollToBottom = () => {
    if (!isEmpty) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  useEffect(() => {
    scrollToBottom();
  }, [activeLeafId, isCurrentChatGenerating, nodes]);

  const getDeepestLeafId = (nodeId) => {
    let current = nodes[nodeId];
    while (current && current.childrenIds && current.childrenIds.length > 0) {
      current = nodes[current.childrenIds[current.childrenIds.length - 1]];
    }
    return current ? current.id : null;
  };

  const persistChatUpdate = async (chatId, payload) => {
    const headers = getAuthHeaders();
    if (!headers || !chatId) return null;

    const apiUrl = getApiUrl();
    try {
      const res = await axios.put(`${apiUrl}/chats/${chatId}`, payload, { headers });
      if (res.data?.chat) {
        const updated = res.data.chat;
        setChats((prev) => {
          const filtered = prev.filter((c) => c.id !== updated.id);
          return [
            {
              id: updated.id,
              title: updated.title,
              created_at: updated.created_at,
              updated_at: updated.updated_at
            },
            ...filtered
          ];
        });
        return updated;
      }
    } catch (err) {
      console.error('Error saving chat:', err);
    }
    return null;
  };

  const handleNav = (nodeId, direction) => {
    const node = nodes[nodeId];
    if (!node) return;
    
    let siblings = [];
    if (node.parentId && nodes[node.parentId]) {
      siblings = nodes[node.parentId].childrenIds;
    } else if (!node.parentId) {
      siblings = Object.values(nodes).filter(n => !n.parentId && n.role === 'user').map(n => n.id);
    }
    
    if (siblings.length <= 1) return;
    
    const currentIndex = siblings.indexOf(nodeId);
    let newIndex = currentIndex;
    
    if (direction === 'prev' && currentIndex > 0) newIndex = currentIndex - 1;
    if (direction === 'next' && currentIndex < siblings.length - 1) newIndex = currentIndex + 1;
    
    if (newIndex !== currentIndex) {
      const targetSiblingId = siblings[newIndex];
      const nextLeaf = getDeepestLeafId(targetSiblingId);
      setActiveLeafId(nextLeaf);
      if (activeChatIdRef.current) {
        persistChatUpdate(activeChatIdRef.current, { activeLeafId: nextLeaf });
      }
    }
  };

  const handleSend = async (overrideText = null, overrideParentId = activeLeafId) => {
    if (isListening) {
      stopListening();
    }
    const textToSend = overrideText !== null ? overrideText : input.trim();
    if (!textToSend) return;
    if (isCurrentChatGenerating || isBlockedByOtherChat) return;
    
    if (overrideText === null) {
      setInput('');
    }

    const userMsgId = Date.now().toString();
    const newUserNode = {
      id: userMsgId,
      role: 'user',
      content: textToSend,
      parentId: overrideParentId,
      childrenIds: []
    };

    const nextNodesAfterUser = { ...nodesRef.current, [userMsgId]: newUserNode };
    if (overrideParentId && nextNodesAfterUser[overrideParentId]) {
      nextNodesAfterUser[overrideParentId] = {
        ...nextNodesAfterUser[overrideParentId],
        childrenIds: [...nextNodesAfterUser[overrideParentId].childrenIds, userMsgId]
      };
    }

    nodesRef.current = nextNodesAfterUser;
    setNodes(nextNodesAfterUser);
    setActiveLeafId(userMsgId);

    const apiUrl = getApiUrl();
    const headers = getAuthHeaders();
    const isBrandNewChat = !activeChatIdRef.current;
    const chatTitle = isBrandNewChat ? generateChatTitle(textToSend) : null;

    if (isBrandNewChat && !headers) {
      setGuestChatTitle(chatTitle);
    }

    let targetChatId = activeChatIdRef.current;
    let targetChatKey = targetChatId || '__guest__';

    if (headers) {
      if (isBrandNewChat) {
        try {
          const createRes = await axios.post(
            `${apiUrl}/chats`,
            {
              title: chatTitle,
              nodes: nextNodesAfterUser,
              activeLeafId: userMsgId
            },
            { headers }
          );
          const created = createRes.data?.chat;
          if (created) {
            targetChatId = created.id;
            targetChatKey = created.id;
            activeChatIdRef.current = created.id;
            setActiveChatId(created.id);
            setChats((prev) => [
              {
                id: created.id,
                title: created.title,
                created_at: created.created_at,
                updated_at: created.updated_at
              },
              ...prev.filter((c) => c.id !== created.id)
            ]);
          }
        } catch (err) {
          console.error('Error creating chat:', err);
        }
      } else {
        persistChatUpdate(targetChatId, {
          nodes: nextNodesAfterUser,
          activeLeafId: userMsgId
        });
      }
    }

    chatTreesRef.current[targetChatKey] = {
      nodes: nextNodesAfterUser,
      activeLeafId: userMsgId
    };

    const controller = new AbortController();
    const requestId = `${targetChatKey}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const existingChatObj = chats.find((c) => c.id === targetChatKey);
    const activeTitle = chatTitle || existingChatObj?.title || guestChatTitle || 'Active chat';
    setChatStatus(targetChatKey, null);
    setChatGenerating(targetChatKey, { abortController: controller, title: activeTitle, requestId });

    const startTime = Date.now();
    const requestHeaders = {
      ...(headers || {}),
      'ngrok-skip-browser-warning': '69420'
    };

    try {
      const response = await axios.post(
        `${apiUrl}/chat`,
        { instruction: textToSend, requestId },
        { headers: requestHeaders, signal: controller.signal }
      );
      
      const endTime = Date.now();
      const timeTaken = formatDuration(endTime - startTime);
      
      const aiMsgId = (Date.now() + 1).toString();
      const newAiNode = {
        id: aiMsgId,
        role: 'ai',
        content: response.data.response || 'No response generated.',
        parentId: userMsgId,
        childrenIds: [],
        timeTaken: timeTaken
      };

      const baseTreeNodes = chatTreesRef.current[targetChatKey]?.nodes || nextNodesAfterUser;
      const nextNodesAfterAi = { ...baseTreeNodes, [aiMsgId]: newAiNode };
      nextNodesAfterAi[userMsgId] = {
        ...nextNodesAfterAi[userMsgId],
        childrenIds: [...(nextNodesAfterAi[userMsgId]?.childrenIds || []), aiMsgId]
      };

      chatTreesRef.current[targetChatKey] = {
        nodes: nextNodesAfterAi,
        activeLeafId: aiMsgId
      };

      const viewingTarget =
        (targetChatId && activeChatIdRef.current === targetChatId) ||
        (!targetChatId && !activeChatIdRef.current && targetChatKey === '__guest__');

      if (viewingTarget) {
        nodesRef.current = nextNodesAfterAi;
        setNodes(nextNodesAfterAi);
        setActiveLeafId(aiMsgId);
        setChatStatus(targetChatKey, null);
      } else {
        setChatStatus(targetChatKey, 'success');
      }

      if (targetChatId) {
        await persistChatUpdate(targetChatId, {
          nodes: nextNodesAfterAi,
          activeLeafId: aiMsgId
        });
      }
    } catch (error) {
      console.error('Error fetching response:', error);
      const isCancelled = axios.isCancel(error);
      const endTime = Date.now();
      const timeTaken = formatDuration(endTime - startTime);
      const aiMsgId = (Date.now() + 1).toString();
      const errorNode = {
        id: aiMsgId,
        role: 'ai',
        content: isCancelled
          ? 'Generation cancelled.'
          : `Error: ${describeConnectionError(error)}`,
        parentId: userMsgId,
        childrenIds: [],
        timeTaken: timeTaken
      };

      const baseTreeNodes = chatTreesRef.current[targetChatKey]?.nodes || nextNodesAfterUser;
      const nextNodesAfterAi = { ...baseTreeNodes, [aiMsgId]: errorNode };
      nextNodesAfterAi[userMsgId] = {
        ...nextNodesAfterAi[userMsgId],
        childrenIds: [...(nextNodesAfterAi[userMsgId]?.childrenIds || []), aiMsgId]
      };

      chatTreesRef.current[targetChatKey] = {
        nodes: nextNodesAfterAi,
        activeLeafId: aiMsgId
      };

      const viewingTarget =
        (targetChatId && activeChatIdRef.current === targetChatId) ||
        (!targetChatId && !activeChatIdRef.current && targetChatKey === '__guest__');

      if (viewingTarget) {
        nodesRef.current = nextNodesAfterAi;
        setNodes(nextNodesAfterAi);
        setActiveLeafId(aiMsgId);
        setChatStatus(targetChatKey, null);
      } else if (!isCancelled) {
        setChatStatus(targetChatKey, 'error');
      }

      if (targetChatId) {
        await persistChatUpdate(targetChatId, {
          nodes: nextNodesAfterAi,
          activeLeafId: aiMsgId
        });
      }
    } finally {
      setChatGenerating(targetChatKey, null);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isCurrentChatGenerating && !isBlockedByOtherChat && input.trim()) {
        handleSend();
      }
    }
  };

  const handleNewChat = () => {
    if (isListening) {
      stopListening();
    }
    // Keep any in-flight generation running in the background
    activeChatIdRef.current = null;
    setActiveChatId(null);
    setGuestChatTitle('');
    nodesRef.current = {};
    setNodes({});
    setActiveLeafId(null);
    setEditingNodeId(null);
    setInput('');
    if (window.innerWidth <= 768) {
      setIsSidebarOpen(false);
    }
    inputRef.current?.focus();
  };

  const handleSelectChat = async (chatId) => {
    if (isListening) {
      stopListening();
    }
    setChatStatus(chatId, null);
    if (chatId === activeChatIdRef.current) {
      if (window.innerWidth <= 768) setIsSidebarOpen(false);
      return;
    }

    // Never cancel background generations when switching to read another conversation
    const cached = chatTreesRef.current[chatId];
    if (activeGenerationsRef.current[chatId] && cached) {
      activeChatIdRef.current = chatId;
      setActiveChatId(chatId);
      nodesRef.current = cached.nodes || {};
      setNodes(cached.nodes || {});
      setActiveLeafId(cached.activeLeafId || null);
      setInput('');
      setEditingNodeId(null);
      if (window.innerWidth <= 768) setIsSidebarOpen(false);
      return;
    }

    const headers = getAuthHeaders();
    if (!headers) return;

    const apiUrl = getApiUrl();
    try {
      const res = await axios.get(`${apiUrl}/chats/${chatId}`, { headers });
      const loaded = res.data?.chat;
      if (loaded) {
        activeChatIdRef.current = loaded.id;
        setActiveChatId(loaded.id);
        const loadedNodes = loaded.nodes || {};
        chatTreesRef.current[loaded.id] = {
          nodes: loadedNodes,
          activeLeafId: loaded.activeLeafId || null
        };
        nodesRef.current = loadedNodes;
        setNodes(loadedNodes);
        setActiveLeafId(loaded.activeLeafId || null);
        setInput('');
        setEditingNodeId(null);
        if (window.innerWidth <= 768) {
          setIsSidebarOpen(false);
        }
      }
    } catch (err) {
      console.error('Error loading chat:', err);
    }
  };

  const handleDeleteChat = async (e, chatId) => {
    e.stopPropagation();
    if (activeGenerationsRef.current[chatId]) {
      handleCancel(chatId);
    }
    const headers = getAuthHeaders();
    if (!headers) return;

    const apiUrl = getApiUrl();
    try {
      await axios.delete(`${apiUrl}/chats/${chatId}`, { headers });
      delete chatTreesRef.current[chatId];
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      if (activeChatIdRef.current === chatId) {
        handleNewChat();
      }
    } catch (err) {
      console.error('Error deleting chat:', err);
    }
  };

  const handleToggleChatMenu = (e, { id, title, isGuest = false }) => {
    e.stopPropagation();
    if (openChatMenu?.id === id) {
      setOpenChatMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 160;
    const estimatedHeight = isGuest ? 96 : 138;
    const openUp = rect.bottom + estimatedHeight + 12 > window.innerHeight;
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));

    setOpenChatMenu({
      id,
      title,
      isGuest,
      left,
      top: rect.bottom + 6,
      bottom: window.innerHeight - rect.top + 6,
      openUp
    });
  };

  const handleStartRename = (e, chatId, currentTitle) => {
    if (e) e.stopPropagation();
    setOpenChatMenu(null);
    setRenamingChatId(chatId);
    setRenameText(currentTitle || '');
  };

  const handleCancelRename = (e) => {
    if (e) e.stopPropagation();
    setRenamingChatId(null);
    setRenameText('');
  };

  const handleCommitRename = async (chatId, originalTitle) => {
    if (savingRenameId === chatId) return;
    const trimmed = renameText.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!trimmed || trimmed === originalTitle) {
      setRenamingChatId(null);
      setRenameText('');
      return;
    }

    if (chatId === '__guest__') {
      setGuestChatTitle(trimmed);
      if (activeGenerationsRef.current.__guest__) {
        activeGenerationsRef.current.__guest__.title = trimmed;
      }
      setRenamingChatId(null);
      setRenameText('');
      return;
    }

    const headers = getAuthHeaders();
    if (!headers) {
      setRenamingChatId(null);
      setRenameText('');
      return;
    }

    setSavingRenameId(chatId);
    const apiUrl = getApiUrl();
    try {
      const res = await axios.patch(
        `${apiUrl}/chats/${chatId}`,
        { title: trimmed },
        { headers }
      );
      const nextTitle = res.data?.chat?.title || trimmed;
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title: nextTitle } : c)));
      if (activeGenerationsRef.current[chatId]) {
        activeGenerationsRef.current[chatId].title = nextTitle;
      }
    } catch (err) {
      console.error('Error renaming chat:', err);
    } finally {
      setSavingRenameId(null);
      setRenamingChatId(null);
      setRenameText('');
    }
  };

  const triggerTextDownload = (title, content) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeFilename(title)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportChat = async (e, targetChatId = null) => {
    if (e) e.stopPropagation();

    const activeId = activeChatIdRef.current;
    const isExportingCurrent =
      targetChatId === null ||
      targetChatId === '__guest__' ||
      (activeId && targetChatId === activeId);

    if (isExportingCurrent) {
      if (currentPath.length === 0) return;
      const activeTitle = activeId
        ? (chats.find((c) => c.id === activeId)?.title || 'Conversation')
        : (guestChatTitle || 'Current Conversation');
      triggerTextDownload(activeTitle, formatChatAsPlainText(activeTitle, currentPath));
      return;
    }

    const chatMeta = chats.find((c) => c.id === targetChatId);
    const fallbackTitle = chatMeta?.title || 'Conversation';
    const cached = chatTreesRef.current[targetChatId];
    if (cached?.nodes && cached?.activeLeafId) {
      const path = buildPathFromTree(cached.nodes, cached.activeLeafId);
      if (path.length > 0) {
        triggerTextDownload(fallbackTitle, formatChatAsPlainText(fallbackTitle, path));
        return;
      }
    }

    const headers = getAuthHeaders();
    if (!headers) return;

    setExportingChatId(targetChatId);
    const apiUrl = getApiUrl();
    try {
      const res = await axios.get(`${apiUrl}/chats/${targetChatId}`, { headers });
      const loaded = res.data?.chat;
      if (!loaded) return;
      const loadedNodes = loaded.nodes || {};
      chatTreesRef.current[loaded.id] = {
        nodes: loadedNodes,
        activeLeafId: loaded.activeLeafId || null
      };
      const path = buildPathFromTree(loadedNodes, loaded.activeLeafId);
      if (path.length === 0) return;
      const chatTitle = loaded.title || fallbackTitle;
      triggerTextDownload(chatTitle, formatChatAsPlainText(chatTitle, path));
    } catch (err) {
      console.error('Error exporting chat:', err);
    } finally {
      setExportingChatId(null);
    }
  };

  const handleCopy = (text, id) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleEditStart = (msg) => {
    setEditingNodeId(msg.id);
    setEditText(msg.content);
  };

  const handleEditSubmit = async (msg) => {
    setEditingNodeId(null);
    const trimmedEdit = editText.trim();
    if (!trimmedEdit || trimmedEdit === msg.content) return; // No change
    if (isCurrentChatGenerating || isBlockedByOtherChat) return;

    const targetChatId = activeChatIdRef.current;
    const targetChatKey = targetChatId || '__guest__';

    // Create a new user node for the branch
    const userMsgId = Date.now().toString();
    const newUserNode = {
      id: userMsgId,
      role: 'user',
      content: trimmedEdit,
      parentId: msg.parentId,
      childrenIds: []
    };

    const nextNodesAfterEdit = { ...nodesRef.current, [userMsgId]: newUserNode };
    if (msg.parentId && nextNodesAfterEdit[msg.parentId]) {
      nextNodesAfterEdit[msg.parentId] = {
        ...nextNodesAfterEdit[msg.parentId],
        childrenIds: [...nextNodesAfterEdit[msg.parentId].childrenIds, userMsgId]
      };
    }

    const path = getActivePath();
    const userNodeIndex = path.findIndex(n => n.id === msg.id);
    const nodesToCopy = [];
    if (userNodeIndex !== -1 && userNodeIndex + 1 < path.length) {
      for (let i = userNodeIndex + 2; i < path.length; i++) {
        nodesToCopy.push(path[i]);
      }
    }

    nodesRef.current = nextNodesAfterEdit;
    setNodes(nextNodesAfterEdit);
    setActiveLeafId(userMsgId);
    chatTreesRef.current[targetChatKey] = {
      nodes: nextNodesAfterEdit,
      activeLeafId: userMsgId
    };

    const controller = new AbortController();
    const requestId = `${targetChatKey}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const existingChatObj = chats.find((c) => c.id === targetChatKey);
    setChatStatus(targetChatKey, null);
    setChatGenerating(targetChatKey, {
      abortController: controller,
      title: existingChatObj?.title || guestChatTitle || 'Active chat',
      requestId
    });
    
    const startTime = Date.now();
    const headers = getAuthHeaders();

    const applyAiAndCopyNodes = (aiNode) => {
      const baseNodes = chatTreesRef.current[targetChatKey]?.nodes || nextNodesAfterEdit;
      const nextNodes = { ...baseNodes, [aiNode.id]: aiNode };
      nextNodes[userMsgId] = {
        ...nextNodes[userMsgId],
        childrenIds: [aiNode.id]
      };

      let parentForCopied = aiNode.id;
      let lastCopiedId = aiNode.id;

      for (const oldNode of nodesToCopy) {
        const newNodeId = Date.now().toString() + Math.random().toString().slice(2, 6);
        const copiedNode = {
          ...oldNode,
          id: newNodeId,
          parentId: parentForCopied,
          childrenIds: []
        };
        nextNodes[newNodeId] = copiedNode;
        nextNodes[parentForCopied] = {
          ...nextNodes[parentForCopied],
          childrenIds: [newNodeId]
        };
        parentForCopied = newNodeId;
        lastCopiedId = newNodeId;
      }

      return { nextNodes, lastCopiedId };
    };

    try {
      const apiUrl = getApiUrl();
      const response = await axios.post(
        `${apiUrl}/chat`,
        { instruction: trimmedEdit, requestId },
        {
          headers: { ...(headers || {}), "ngrok-skip-browser-warning": "69420" },
          signal: controller.signal
        }
      );
      
      const endTime = Date.now();
      const timeTaken = formatDuration(endTime - startTime);
      
      const aiMsgId = (Date.now() + 1).toString();
      const newAiNode = {
        id: aiMsgId,
        role: 'ai',
        content: response.data.response || 'No response generated.',
        parentId: userMsgId,
        childrenIds: [],
        timeTaken: timeTaken
      };
      
      const { nextNodes, lastCopiedId } = applyAiAndCopyNodes(newAiNode);
      chatTreesRef.current[targetChatKey] = {
        nodes: nextNodes,
        activeLeafId: lastCopiedId
      };

      const viewingTarget =
        (targetChatId && activeChatIdRef.current === targetChatId) ||
        (!targetChatId && !activeChatIdRef.current && targetChatKey === '__guest__');

      if (viewingTarget) {
        nodesRef.current = nextNodes;
        setNodes(nextNodes);
        setActiveLeafId(prevId => prevId === userMsgId ? lastCopiedId : prevId);
        setChatStatus(targetChatKey, null);
      } else {
        setChatStatus(targetChatKey, 'success');
      }

      if (targetChatId) {
        await persistChatUpdate(targetChatId, {
          nodes: nextNodes,
          activeLeafId: lastCopiedId
        });
      }

    } catch (error) {
      console.error('Error fetching response:', error);
      const isCancelled = axios.isCancel(error);
      const endTime = Date.now();
      const timeTaken = formatDuration(endTime - startTime);
      const aiMsgId = (Date.now() + 1).toString();
      const errorNode = {
        id: aiMsgId,
        role: 'ai',
        content: isCancelled ? 'Generation cancelled.' : `Error: ${describeConnectionError(error)}`,
        parentId: userMsgId,
        childrenIds: [],
        timeTaken: timeTaken
      };
      
      const { nextNodes, lastCopiedId } = applyAiAndCopyNodes(errorNode);
      chatTreesRef.current[targetChatKey] = {
        nodes: nextNodes,
        activeLeafId: lastCopiedId
      };

      const viewingTarget =
        (targetChatId && activeChatIdRef.current === targetChatId) ||
        (!targetChatId && !activeChatIdRef.current && targetChatKey === '__guest__');

      if (viewingTarget) {
        nodesRef.current = nextNodes;
        setNodes(nextNodes);
        setActiveLeafId(prevId => prevId === userMsgId ? lastCopiedId : prevId);
        setChatStatus(targetChatKey, null);
      } else if (!isCancelled) {
        setChatStatus(targetChatKey, 'error');
      }

      if (targetChatId) {
        await persistChatUpdate(targetChatId, {
          nodes: nextNodes,
          activeLeafId: lastCopiedId
        });
      }

    } finally {
      setChatGenerating(targetChatKey, null);
    }
  };

  if (route === '/login' || route === '/signup') {
    return (
      <AuthPage
        mode={route === '/signup' ? 'signup' : 'login'}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSwitchMode={(nextMode) => navigate(nextMode === 'signup' ? '/signup' : '/login')}
        onBackToChat={() => navigate('/')}
        onAuthSuccess={handleAuthSuccess}
      />
    );
  }

  if (route === '/plans') {
    return (
      <PlansPage
        user={user}
        theme={theme}
        onToggleTheme={toggleTheme}
        onBackToChat={() => navigate('/')}
        onGoToLogin={() => navigate('/login')}
        onPlanUpdated={handleUserUpdated}
      />
    );
  }

  if (route === '/settings') {
    return (
      <SettingsPage
        user={user}
        theme={theme}
        onToggleTheme={toggleTheme}
        onBackToChat={() => navigate('/')}
        onOpenPlans={() => navigate('/plans')}
        onGoToLogin={() => navigate('/login')}
        onProfileUpdated={handleUserUpdated}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="app-layout" data-theme={theme}>
      
      {/* Mobile Sidebar Overlay */}
      <div 
        className={`sidebar-overlay ${isSidebarOpen ? 'open' : ''}`} 
        onClick={() => setIsSidebarOpen(false)}
      ></div>

      {/* Floating Toggle Button (Visible when sidebar is closed) */}
      {!isSidebarOpen && (
        <button className="floating-toggle-btn" onClick={toggleSidebar} title="Open Sidebar">
          <ChevronRight size={24} />
        </button>
      )}

      {/* Sidebar for Chat History */}
      <div className={`sidebar ${!isSidebarOpen ? 'closed' : ''}`}>
        
        <div className="sidebar-header">
          <img src={theme === 'light' ? LogoBlack : LogoWhite} alt="RAIZ" className="sidebar-logo" />
          <button className="sidebar-toggle-btn" onClick={toggleSidebar} title="Close Sidebar">
            <ChevronLeft size={24} />
          </button>
        </div>

        <button className="new-chat-btn" onClick={handleNewChat}>
          <Plus size={18} />
          New chat
        </button>
        
        <div className="history-list" onScroll={() => openChatMenu && setOpenChatMenu(null)}>
          {user ? (
            chats.length > 0 ? (
              chats.map((chat) => {
                const isSelected = activeChatId === chat.id;
                const isRunning = Boolean(activeGenerations[chat.id]);
                const isRenaming = renamingChatId === chat.id;
                const awayStatus = !isSelected
                  ? (isRunning ? 'generating' : chatStatuses[chat.id] || null)
                  : null;

                return (
                  <div
                    key={chat.id}
                    className={`history-item ${isSelected ? 'active' : ''} ${awayStatus ? `status-${awayStatus}` : ''} ${isRenaming ? 'is-renaming' : ''}`}
                    onClick={() => {
                      if (!isRenaming) handleSelectChat(chat.id);
                    }}
                    title={chat.title}
                  >
                    {isRunning ? (
                      <span className="history-gen-spinner" title="Generating..."></span>
                    ) : awayStatus ? (
                      <span className="history-dot-slot" title={awayStatus === 'success' ? 'Response ready' : 'Failed'}>
                        <span className={`history-status-dot ${awayStatus}`}></span>
                      </span>
                    ) : (
                      <MessageSquare size={16} />
                    )}

                    {isRenaming ? (
                      <>
                        <input
                          ref={renameInputRef}
                          type="text"
                          className="history-rename-input"
                          value={renameText}
                          maxLength={80}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleCommitRename(chat.id, chat.title);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelRename(e);
                            }
                          }}
                          onBlur={() => handleCommitRename(chat.id, chat.title)}
                          aria-label={`Rename ${chat.title}`}
                        />
                        <div className="history-actions visible">
                          <button
                            type="button"
                            className="history-action-btn save"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCommitRename(chat.id, chat.title);
                            }}
                            title="Save name"
                            aria-label="Save chat name"
                          >
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            className="history-action-btn"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={handleCancelRename}
                            title="Cancel rename"
                            aria-label="Cancel rename"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <span className="history-title">{chat.title}</span>
                        <button
                          type="button"
                          className={`history-menu-trigger ${openChatMenu?.id === chat.id ? 'open' : ''}`}
                          onClick={(e) => handleToggleChatMenu(e, { id: chat.id, title: chat.title })}
                          title="Chat options"
                          aria-label={`Options for ${chat.title}`}
                          aria-expanded={openChatMenu?.id === chat.id}
                          aria-haspopup="menu"
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="history-empty">No saved chats yet</div>
            )
          ) : (
            <div className={`history-item ${!isEmpty ? 'active' : ''} ${renamingChatId === '__guest__' ? 'is-renaming' : ''}`}>
              <MessageSquare size={16} />
              {renamingChatId === '__guest__' ? (
                <>
                  <input
                    ref={renameInputRef}
                    type="text"
                    className="history-rename-input"
                    value={renameText}
                    maxLength={80}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCommitRename('__guest__', guestChatTitle || 'Current Conversation');
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        handleCancelRename(e);
                      }
                    }}
                    onBlur={() => handleCommitRename('__guest__', guestChatTitle || 'Current Conversation')}
                    aria-label="Rename conversation"
                  />
                  <div className="history-actions visible">
                    <button
                      type="button"
                      className="history-action-btn save"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCommitRename('__guest__', guestChatTitle || 'Current Conversation');
                      }}
                      title="Save name"
                      aria-label="Save conversation name"
                    >
                      <Check size={14} />
                    </button>
                    <button
                      type="button"
                      className="history-action-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleCancelRename}
                      title="Cancel rename"
                      aria-label="Cancel rename"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="history-title">{guestChatTitle || 'Current Conversation'}</span>
                  {!isEmpty && (
                    <button
                      type="button"
                      className={`history-menu-trigger ${openChatMenu?.id === '__guest__' ? 'open' : ''}`}
                      onClick={(e) => handleToggleChatMenu(e, {
                        id: '__guest__',
                        title: guestChatTitle || 'Current Conversation',
                        isGuest: true
                      })}
                      title="Chat options"
                      aria-label="Options for current conversation"
                      aria-expanded={openChatMenu?.id === '__guest__'}
                      aria-haspopup="menu"
                    >
                      <MoreHorizontal size={16} />
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {openChatMenu && (
          <div
            className="history-menu-popover"
            role="menu"
            style={{
              left: `${openChatMenu.left}px`,
              ...(openChatMenu.openUp
                ? { bottom: `${openChatMenu.bottom}px` }
                : { top: `${openChatMenu.top}px` })
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="history-menu-item"
              onClick={(e) => handleStartRename(e, openChatMenu.id, openChatMenu.title)}
            >
              <Edit2 size={14} />
              <span>Rename</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="history-menu-item"
              disabled={exportingChatId === openChatMenu.id}
              onClick={(e) => {
                const targetId = openChatMenu.id;
                setOpenChatMenu(null);
                handleExportChat(e, targetId);
              }}
            >
              <Download size={14} />
              <span>{exportingChatId === openChatMenu.id ? 'Exporting...' : 'Export .txt'}</span>
            </button>
            {!openChatMenu.isGuest && (
              <>
                <div className="history-menu-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="history-menu-item danger"
                  onClick={(e) => {
                    const targetId = openChatMenu.id;
                    setOpenChatMenu(null);
                    handleDeleteChat(e, targetId);
                  }}
                >
                  <Trash2 size={14} />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>
        )}

        <div className="sidebar-footer" ref={profileMenuRef}>
          {user ? (
            <div className="profile-menu-wrapper">
              {isProfileMenuOpen && (
                <div className="profile-popover" role="menu">
                  <div className="profile-popover-header">
                    <div className="profile-popover-email">{user.email}</div>
                    <div className="profile-popover-plan">
                      <span>Current plan</span>
                      <span className={`plan-pill plan-${(user.plan || 'standard').toLowerCase()}`}>
                        {formatPlanLabel(user.plan)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    className="profile-menu-item"
                    onClick={() => navigate('/plans')}
                  >
                    <Sparkles size={16} />
                    <span>{(user.plan || 'standard').toLowerCase() === 'max' ? 'Browse plans' : 'Upgrade plans'}</span>
                    <span className={`plan-pill compact plan-${(user.plan || 'standard').toLowerCase()}`}>
                      {formatPlanLabel(user.plan)}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className="profile-menu-item"
                    onClick={() => navigate('/settings')}
                  >
                    <Settings size={16} />
                    <span>Settings</span>
                  </button>

                  <div className="profile-menu-divider" />

                  <button
                    type="button"
                    role="menuitem"
                    className="profile-menu-item danger"
                    onClick={handleLogout}
                  >
                    <LogOut size={16} />
                    <span>Log out</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                className={`user-profile ${isProfileMenuOpen ? 'active' : ''}`}
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="menu"
              >
                <div className="avatar signed-in">{getInitials(user.name)}</div>
                <div className="user-profile-meta">
                  <div className="user-profile-top">
                    <span className="user-profile-name">{user.name}</span>
                    <span className={`plan-pill compact plan-${(user.plan || 'standard').toLowerCase()}`}>
                      {formatPlanLabel(user.plan)}
                    </span>
                  </div>
                  <span className="user-profile-email">{user.email}</span>
                </div>
                <ChevronsUpDown size={16} className="profile-chevron" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="user-profile"
              onClick={() => navigate('/login')}
            >
              <div className="avatar user">
                <User size={16} />
              </div>
              <span>Sign in</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Chat Interface */}
      <div className={`main-chat ${isEmpty ? 'is-empty' : ''}`}>
        <div className="header">
          <div className="header-right">
            {!isEmpty && (
              <button
                type="button"
                className="header-export-btn"
                onClick={(e) => handleExportChat(e)}
                title="Export chat as plain text (.txt)"
              >
                <Download size={16} />
                <span>Export .txt</span>
              </button>
            )}
            <button className="theme-toggle" onClick={toggleTheme} title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}>
              {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </button>
          </div>
        </div>

        {/* Hero Section shown when empty */}
        <div className="hero-section">
          <h1>How can I help you today?</h1>
        </div>

        <div className="chat-messages">
          {currentPath.map((msg) => {
            const isEditing = editingNodeId === msg.id;
            
            let displaySiblings = [];
            let navNodeId = msg.id;

            if (msg.role === 'user') {
              if (msg.parentId && nodes[msg.parentId]) {
                displaySiblings = nodes[msg.parentId].childrenIds;
              } else if (!msg.parentId) {
                displaySiblings = Object.values(nodes).filter(n => !n.parentId && n.role === 'user').map(n => n.id);
              }
            } else if (msg.role === 'ai') {
              const parentNode = nodes[msg.parentId];
              if (parentNode) {
                if (parentNode.parentId && nodes[parentNode.parentId]) {
                  displaySiblings = nodes[parentNode.parentId].childrenIds;
                } else if (!parentNode.parentId) {
                  displaySiblings = Object.values(nodes).filter(n => !n.parentId && n.role === 'user').map(n => n.id);
                }
                navNodeId = parentNode.id;
              }
            }
            
            let siblingCount = displaySiblings.length || 1;
            let currentIndex = displaySiblings.indexOf(navNodeId);
            if (currentIndex === -1) currentIndex = 0;

            return (
              <div key={msg.id} className={`message-wrapper ${msg.role}`}>
                <div className="message-content">
                  
                  {msg.role === 'user' && !isEditing && (
                    <div className="message-header">
                      {user ? (
                        <div className="avatar signed-in" title={user.name}>
                          {getInitials(user.name)}
                        </div>
                      ) : (
                        <div className="avatar user">
                          <User size={16} />
                        </div>
                      )}
                      <span>You</span>
                    </div>
                  )}

                  {msg.role === 'ai' && !isEditing && (
                    <div className="message-header ai-header">
                      <span>Response</span>
                      {msg.timeTaken && reloadingNodeId !== msg.id && <span className="time-taken">{msg.timeTaken}</span>}
                    </div>
                  )}

                  {isEditing ? (
                    <div className="edit-container">
                      <textarea
                        className="edit-textarea"
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        autoFocus
                      />
                      <div className="edit-actions">
                        <button className="btn-cancel" onClick={() => setEditingNodeId(null)}>Cancel</button>
                        <button className="btn-save" onClick={() => handleEditSubmit(msg)}>Save</button>
                      </div>
                    </div>
                  ) : reloadingNodeId === msg.id ? (
                    <div className="loading-dots">
                      <span className="dot"></span>
                      <span className="dot"></span>
                      <span className="dot"></span>
                      <span className="dot"></span>
                    </div>
                  ) : (
                    <div className="message-bubble">
                      {msg.content}
                    </div>
                  )}

                  <div className="message-actions">
                    {siblingCount > 1 && msg.role === 'user' && (
                      <div className="branch-nav">
                        <button disabled={currentIndex === 0} onClick={() => handleNav(navNodeId, 'prev')} title="Previous Version">
                          <ChevronLeft size={16} />
                        </button>
                        <span>{currentIndex + 1} / {siblingCount}</span>
                        <button disabled={currentIndex === siblingCount - 1} onClick={() => handleNav(navNodeId, 'next')} title="Next Version">
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    )}

                    {msg.role === 'ai' && reloadingNodeId !== msg.id && (
                      <button 
                        className="action-btn" 
                        onClick={() => handleCopy(msg.content, msg.id)}
                        title="Copy response"
                      >
                        {copiedId === msg.id ? <Check size={16} /> : <Copy size={16} />}
                      </button>
                    )}
                    
                    {!isEditing && msg.role === 'user' && !isCurrentChatGenerating && !isBlockedByOtherChat && (
                      <button 
                        className="action-btn" 
                        onClick={() => handleEditStart(msg)}
                        title="Edit prompt"
                      >
                        <Edit2 size={16} />
                      </button>
                    )}
                  </div>

                </div>
              </div>
            );
          })}
          
          {isCurrentChatGenerating && !reloadingNodeId && (
            <div className="message-wrapper ai">
              <div className="message-content">
                <div className="loading-dots">
                  <span className="dot"></span>
                  <span className="dot"></span>
                  <span className="dot"></span>
                  <span className="dot"></span>
                </div>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="input-area-wrapper">
          {speechError && (
            <div className="speech-error">{speechError}</div>
          )}
          {isBlockedByOtherChat && (
            <div className="concurrency-banner" role="status">
              <span>
                {maxConcurrentChats === 1
                  ? `Model is busy in "${activeGenerations[firstActiveChatKey]?.title || 'another chat'}".`
                  : `All ${maxConcurrentChats} parallel model instances are busy.`}
              </span>
              <div className="concurrency-banner-actions">
                {firstActiveChatKey && firstActiveChatKey !== '__guest__' && (
                  <button
                    type="button"
                    className="concurrency-link-btn"
                    onClick={() => handleSelectChat(firstActiveChatKey)}
                  >
                    View active chat
                  </button>
                )}
                {maxConcurrentChats === 1 && (
                  <button
                    type="button"
                    className="concurrency-upgrade-btn"
                    onClick={() => navigate('/plans')}
                  >
                    Upgrade to Max
                  </button>
                )}
              </div>
            </div>
          )}
          <div className={`input-container ${isListening ? 'listening' : ''} ${isBlockedByOtherChat ? 'blocked' : ''}`}>
            <textarea
              ref={inputRef}
              className="chat-input"
              value={input}
              onChange={(e) => {
                if (isListening || shouldListenRef.current) {
                  stopListening();
                }
                setInput(e.target.value);
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                isBlockedByOtherChat
                  ? 'Wait for the running chat to finish (or upgrade to Max for parallel chats)...'
                  : isListening
                    ? 'Listening... speak your prompt'
                    : 'Message your assistant...'
              }
              rows={1}
            />
            <button
              type="button"
              className={`mic-btn ${isListening ? 'listening' : ''}`}
              onClick={toggleListening}
              disabled={isCurrentChatGenerating || isBlockedByOtherChat}
              title={
                !SpeechRecognitionAPI
                  ? 'Voice input unavailable in this browser'
                  : isListening
                    ? 'Stop voice input'
                    : 'Speak prompt'
              }
            >
              {isListening ? (
                <>
                  <span className="voice-bars" aria-hidden="true">
                    <span></span>
                    <span></span>
                    <span></span>
                    <span></span>
                  </span>
                  <span className="mic-stop-label">Stop</span>
                </>
              ) : (
                <Mic size={18} />
              )}
            </button>
            {isCurrentChatGenerating ? (
              <button 
                className="send-btn stop-btn" 
                onClick={() => handleCancel(currentChatKey)}
                title="Stop generating"
              >
                <div className="stop-icon-wrapper">
                  <div className="spinner-ring"></div>
                  <Square fill="currentColor" size={12} className="inner-square" />
                </div>
              </button>
            ) : (
              <button 
                className="send-btn" 
                onClick={() => handleSend(null, activeLeafId)} 
                disabled={!input.trim() || isBlockedByOtherChat}
                title={isBlockedByOtherChat ? 'Model busy in another chat' : 'Send message'}
              >
                <Send size={18} />
              </button>
            )}
          </div>
          <div className="disclaimer-text">
            RAIZ is an AI, and it can make mistakes.
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;

