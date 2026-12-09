let socket;
let currentUser = null;
let currentView = 'public';
let selectedPrivateUser = null;
let selectedGroup = null;
let typingTimeout;

// DOM Elements
const loginScreen = document.getElementById('loginScreen');
const chatScreen = document.getElementById('chatScreen');
const loginBtn = document.getElementById('loginBtn');
const logoutBtn = document.getElementById('logoutBtn');

// Login form
const nameInput = document.getElementById('nameInput');
const rankSelect = document.getElementById('rankSelect');
const unitInput = document.getElementById('unitInput');
const accessCodeInput = document.getElementById('accessCodeInput');
const serverInput = document.getElementById('serverInput');

// User profile
const userAvatar = document.getElementById('userAvatar');
const userName = document.getElementById('userName');
const userRank = document.getElementById('userRank');
const accessLevel = document.getElementById('accessLevel');
const unitInfo = document.getElementById('unitInfo');

// Navigation
const navTabs = document.querySelectorAll('.nav-tab');

// Views
const publicView = document.getElementById('publicView');
const privateView = document.getElementById('privateView');
const groupsView = document.getElementById('groupsView');

// Users list
const usersList = document.getElementById('usersList');
const userCount = document.getElementById('userCount');

// Messages
const publicMessages = document.getElementById('publicMessages');
const privateMessages = document.getElementById('privateMessages');
const groupMessages = document.getElementById('groupMessages');
const typingIndicator = document.getElementById('typingIndicator');

// Message inputs
const publicMessageInput = document.getElementById('publicMessageInput');
const publicSendBtn = document.getElementById('publicSendBtn');
const privateMessageInput = document.getElementById('privateMessageInput');
const privateSendBtn = document.getElementById('privateSendBtn');
const groupMessageInput = document.getElementById('groupMessageInput');
const groupSendBtn = document.getElementById('groupSendBtn');

// Groups
const createGroupBtn = document.getElementById('createGroupBtn');
const groupModal = document.getElementById('groupModal');
const closeGroupModal = document.getElementById('closeGroupModal');
const cancelGroupBtn = document.getElementById('cancelGroupBtn');
const confirmGroupBtn = document.getElementById('confirmGroupBtn');
const groupsContainer = document.getElementById('groupsContainer');

// Info panel
const systemTime = document.getElementById('systemTime');

// ===== INITIALIZATION =====
document.addEventListener('DOMContentLoaded', () => {
    setupEventListeners();
    updateSystemTime();
    setInterval(updateSystemTime, 1000);
});

function setupEventListeners() {
    // Login
    loginBtn.addEventListener('click', handleLogin);
    nameInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleLogin();
    });
    
    // Logout
    logoutBtn.addEventListener('click', handleLogout);
    
    // Navigation tabs
    navTabs.forEach(tab => {
        tab.addEventListener('click', () => switchView(tab.dataset.view));
    });
    
    // Public chat
    publicSendBtn.addEventListener('click', () => sendPublicMessage());
    publicMessageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendPublicMessage();
    });
    publicMessageInput.addEventListener('input', () => handleTyping('public'));
    
    // Private chat
    privateSendBtn.addEventListener('click', () => sendPrivateMessage());
    privateMessageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendPrivateMessage();
    });
    
    // Group chat
    groupSendBtn.addEventListener('click', () => sendGroupMessage());
    groupMessageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendGroupMessage();
    });
    
    // Groups modal
    createGroupBtn.addEventListener('click', () => openGroupModal());
    closeGroupModal.addEventListener('click', () => closeModal());
    cancelGroupBtn.addEventListener('click', () => closeModal());
    confirmGroupBtn.addEventListener('click', () => createGroup());
}

// ===== LOGIN =====
async function handleLogin() {
    const name = nameInput.value.trim();
    const rank = rankSelect.value;
    const unit = unitInput.value.trim();
    const accessCode = accessCodeInput.value.trim();
    const server = serverInput.value.trim();
    
    // Validation
    if (!name) {
        alert('⚠️ Molim te unesi ime i prezime!');
        nameInput.focus();
        return;
    }
    
    if (!rank) {
        alert('⚠️ Molim te odaberi čin!');
        rankSelect.focus();
        return;
    }
    
    if (!unit) {
        alert('⚠️ Molim te unesi postrojbu!');
        unitInput.focus();
        return;
    }
    
    if (!accessCode) {
        alert('⚠️ Molim te unesi pristupni kod!');
        accessCodeInput.focus();
        return;
    }
    
    if (!server) {
        alert('⚠️ Molim te unesi adresu servera!');
        serverInput.focus();
        return;
    }
    
    // Validate access code
    try {
        const serverUrl = server.startsWith('http') ? server : `http://${server}`;
        const response = await fetch(`${serverUrl}/api/validate-access`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: accessCode })
        });
        
        const result = await response.json();
        
        if (!result.valid) {
            alert('❌ Nevažeći pristupni kod! Kontaktiraj IT službu.');
            accessCodeInput.focus();
            return;
        }
        
        // Connect to server
        connectToServer(serverUrl, {
            name: name,
            rank: rank,
            unit: unit,
            accessLevel: result.access.level
        });
        
    } catch (error) {
        alert('❌ Greška pri spajanju na server! Provjeri adresu servera.');
        console.error('Login error:', error);
    }
}

function connectToServer(serverUrl, userData) {
    try {
        socket = io(serverUrl);
        
        socket.on('connect', () => {
            console.log('✅ Spojeno na server');
            socket.emit('authenticate', userData);
        });
        
        socket.on('authenticated', (user) => {
            currentUser = user;
            showChatScreen();
            updateUserProfile();
        });
        
        socket.on('userJoined', (data) => {
            displaySystemMessage(`${data.user.rank} ${data.user.name} se pridružio komunikacijskoj mreži`);
            updateUsersList(data.users);
        });
        
        socket.on('userLeft', (data) => {
            displaySystemMessage(`${data.user.rank} ${data.user.name} je napustio komunikacijsku mrežu`);
            updateUsersList(data.users);
            
            // Clear private chat if user left
            if (selectedPrivateUser && selectedPrivateUser.id === data.user.id) {
                selectedPrivateUser = null;
                privateMessages.innerHTML = '';
                document.getElementById('privateChannelInfo').textContent = 'Korisnik je napustio mrežu';
            }
        });
        
        socket.on('previousMessages', (messages) => {
            messages.forEach(msg => displayPublicMessage(msg));
        });
        
        socket.on('newMessage', (message) => {
            displayPublicMessage(message);
        });
        
        socket.on('privateMessage', (message) => {
            displayPrivateMessage(message);
        });
        
        socket.on('groupsList', (groups) => {
            updateGroupsList(groups);
        });
        
        socket.on('groupCreated', (group) => {
            addGroupToList(group);
        });
        
        socket.on('newGroupMessage', (data) => {
            if (selectedGroup && selectedGroup.id === data.groupId) {
                displayGroupMessage(data.message);
            }
        });
        
        socket.on('userTyping', (data) => {
            showTypingIndicator(data.userName);
        });
        
        socket.on('connect_error', (error) => {
            alert('❌ Greška pri spajanju na server!');
            console.error('Connection error:', error);
        });
        
        socket.on('disconnect', () => {
            displaySystemMessage('⚠️ Veza sa serverom je prekinuta');
        });
        
    } catch (error) {
        alert('❌ Greška pri inicijalizaciji: ' + error.message);
    }
}

function showChatScreen() {
    loginScreen.classList.remove('active');
    chatScreen.classList.add('active');
}

function updateUserProfile() {
    const initial = currentUser.name.charAt(0).toUpperCase();
    userAvatar.textContent = initial;
    userName.textContent = currentUser.name;
    userRank.textContent = currentUser.rank;
    accessLevel.textContent = currentUser.accessLevel.toUpperCase();
    unitInfo.textContent = currentUser.unit;
}

// ===== LOGOUT =====
function handleLogout() {
    if (confirm('⚠️ Jesi li siguran da želiš prekinuti vezu?')) {
        if (socket) {
            socket.disconnect();
        }
        
        // Reset
        currentUser = null;
        selectedPrivateUser = null;
        selectedGroup = null;
        
        // Clear UI
        publicMessages.innerHTML = '';
        privateMessages.innerHTML = '';
        usersList.innerHTML = '';
        groupsContainer.innerHTML = '<div class="no-groups">Nema aktivnih grupa. Stvori novu grupu.</div>';
        
        // Show login screen
        chatScreen.classList.remove('active');
        loginScreen.classList.add('active');
        
        // Clear inputs
        accessCodeInput.value = '';
    }
}

// ===== NAVIGATION =====
function switchView(view) {
    currentView = view;
    
    // Update tabs
    navTabs.forEach(tab => {
        if (tab.dataset.view === view) {
            tab.classList.add('active');
        } else {
            tab.classList.remove('active');
        }
    });
    
    // Update views
    publicView.classList.remove('active');
    privateView.classList.remove('active');
    groupsView.classList.remove('active');
    
    if (view === 'public') {
        publicView.classList.add('active');
        publicMessageInput.focus();
    } else if (view === 'private') {
        privateView.classList.add('active');
        if (selectedPrivateUser) {
            privateMessageInput.focus();
        }
    } else if (view === 'groups') {
        groupsView.classList.add('active');
    }
}

// ===== USERS LIST =====
function updateUsersList(users) {
    usersList.innerHTML = '';
    userCount.textContent = users.length;
    
    users.forEach(user => {
        const userItem = document.createElement('div');
        userItem.className = 'user-item';
        if (selectedPrivateUser && selectedPrivateUser.id === user.id) {
            userItem.classList.add('selected');
        }
        
        const avatar = document.createElement('div');
        avatar.className = 'user-item-avatar';
        avatar.textContent = user.name.charAt(0).toUpperCase();
        
        const info = document.createElement('div');
        info.className = 'user-item-info';
        
        const name = document.createElement('div');
        name.className = 'user-item-name';
        name.textContent = user.name;
        if (user.id === currentUser.id) {
            name.textContent += ' (TI)';
        }
        
        const rank = document.createElement('div');
        rank.className = 'user-item-rank';
        rank.textContent = user.rank;
        
        info.appendChild(name);
        info.appendChild(rank);
        
        const status = document.createElement('div');
        status.className = 'user-status';
        
        userItem.appendChild(avatar);
        userItem.appendChild(info);
        userItem.appendChild(status);
        
        // Click to open private chat
        if (user.id !== currentUser.id) {
            userItem.addEventListener('click', () => {
                selectedPrivateUser = user;
                switchView('private');
                updateUsersList(users); // Refresh to show selected
                document.getElementById('privateChannelInfo').textContent = `Privatna komunikacija s ${user.rank} ${user.name}`;
                privateMessageInput.focus();
            });
        }
        
        usersList.appendChild(userItem);
    });
}

// ===== PUBLIC MESSAGES =====
function sendPublicMessage() {
    const text = publicMessageInput.value.trim();
    if (!text || !socket || !socket.connected) return;
    
    socket.emit('sendMessage', { text: text });
    publicMessageInput.value = '';
    publicMessageInput.focus();
}

function displayPublicMessage(message) {
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message';
    if (message.userId === currentUser.id) {
        messageDiv.classList.add('own');
    }
    
    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.textContent = message.userName.charAt(0).toUpperCase();
    
    const content = document.createElement('div');
    content.className = 'message-content';
    
    const header = document.createElement('div');
    header.className = 'message-header';
    
    const username = document.createElement('span');
    username.className = 'message-username';
    username.textContent = message.userName;
    
    const rank = document.createElement('span');
    rank.className = 'message-rank';
    rank.textContent = message.userRank;
    
    header.appendChild(username);
    header.appendChild(rank);
    
    const text = document.createElement('div');
    text.className = 'message-text';
    text.textContent = message.text;
    
    const time = document.createElement('div');
    time.className = 'message-time';
    time.textContent = formatTime(new Date(message.timestamp));
    
    content.appendChild(header);
    content.appendChild(text);
    content.appendChild(time);
    
    messageDiv.appendChild(avatar);
    messageDiv.appendChild(content);
    
    publicMessages.appendChild(messageDiv);
    publicMessages.scrollTop = publicMessages.scrollHeight;
}

// ===== PRIVATE MESSAGES =====
function sendPrivateMessage() {
    const text = privateMessageInput.value.trim();
    if (!text || !socket || !socket.connected || !selectedPrivateUser) return;
    
    socket.emit('sendPrivateMessage', {
        recipientId: selectedPrivateUser.id,
        recipientName: selectedPrivateUser.name,
        text: text
    });
    
    privateMessageInput.value = '';
    privateMessageInput.focus();
}

function displayPrivateMessage(message) {
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message';
    
    const isOwn = message.from.id === currentUser.id;
    if (isOwn) {
        messageDiv.classList.add('own');
    }
    
    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.textContent = isOwn ? message.from.name.charAt(0).toUpperCase() : message.from.name.charAt(0).toUpperCase();
    
    const content = document.createElement('div');
    content.className = 'message-content';
    
    const header = document.createElement('div');
    header.className = 'message-header';
    
    const username = document.createElement('span');
    username.className = 'message-username';
    username.textContent = isOwn ? message.from.name : message.from.name;
    
    const rank = document.createElement('span');
    rank.className = 'message-rank';
    rank.textContent = isOwn ? message.from.rank : message.from.rank;
    
    header.appendChild(username);
    header.appendChild(rank);
    
    const text = document.createElement('div');
    text.className = 'message-text';
    text.textContent = message.text;
    
    const time = document.createElement('div');
    time.className = 'message-time';
    time.textContent = formatTime(new Date(message.timestamp));
    
    content.appendChild(header);
    content.appendChild(text);
    content.appendChild(time);
    
    messageDiv.appendChild(avatar);
    messageDiv.appendChild(content);
    
    privateMessages.appendChild(messageDiv);
    privateMessages.scrollTop = privateMessages.scrollHeight;
}

// ===== GROUPS =====
function openGroupModal() {
    groupModal.classList.add('active');
    document.getElementById('groupName').focus();
}

function closeModal() {
    groupModal.classList.remove('active');
    document.getElementById('groupName').value = '';
    document.getElementById('groupDesc').value = '';
}

function createGroup() {
    const name = document.getElementById('groupName').value.trim();
    const description = document.getElementById('groupDesc').value.trim();
    
    if (!name) {
        alert('⚠️ Unesi naziv grupe!');
        return;
    }
    
    socket.emit('createGroup', {
        name: name,
        description: description
    });
    
    closeModal();
}

function updateGroupsList(groups) {
    if (groups.length === 0) {
        groupsContainer.innerHTML = '<div class="no-groups">Nema aktivnih grupa. Stvori novu grupu.</div>';
        return;
    }
    
    groupsContainer.innerHTML = '';
    groups.forEach(group => addGroupToList(group));
}

function addGroupToList(group) {
    const noGroups = groupsContainer.querySelector('.no-groups');
    if (noGroups) {
        groupsContainer.innerHTML = '';
    }
    
    const groupCard = document.createElement('div');
    groupCard.className = 'group-card';
    
    const name = document.createElement('div');
    name.className = 'group-name';
    name.textContent = group.name;
    
    const desc = document.createElement('div');
    desc.className = 'group-desc';
    desc.textContent = group.description || 'Bez opisa';
    
    const meta = document.createElement('div');
    meta.className = 'group-meta';
    meta.innerHTML = `
        <span>👤 ${group.creator}</span>
        <span>👥 ${group.members.length} članova</span>
    `;
    
    groupCard.appendChild(name);
    groupCard.appendChild(desc);
    groupCard.appendChild(meta);
    
    groupCard.addEventListener('click', () => {
        selectedGroup = group;
        socket.emit('joinGroup', group.id);
        // Show group chat interface
        // This would need additional UI implementation
    });
    
    groupsContainer.appendChild(groupCard);
}

function sendGroupMessage() {
    const text = groupMessageInput.value.trim();
    if (!text || !socket || !socket.connected || !selectedGroup) return;
    
    socket.emit('sendGroupMessage', {
        groupId: selectedGroup.id,
        text: text
    });
    
    groupMessageInput.value = '';
    groupMessageInput.focus();
}

function displayGroupMessage(message) {
    // Similar to displayPublicMessage
    // Implementation would be similar
}

// ===== SYSTEM MESSAGES =====
function displaySystemMessage(text) {
    const messageDiv = document.createElement('div');
    messageDiv.className = 'system-message';
    messageDiv.textContent = `🔔 ${text}`;
    publicMessages.appendChild(messageDiv);
    publicMessages.scrollTop = publicMessages.scrollHeight;
}

// ===== TYPING INDICATOR =====
function handleTyping(location) {
    if (socket && socket.connected) {
        socket.emit('typing', { location: location });
    }
}

function showTypingIndicator(userName) {
    typingIndicator.textContent = `${userName} piše...`;
    typingIndicator.style.display = 'block';
    
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
        typingIndicator.style.display = 'none';
    }, 2000);
}

// ===== UTILITIES =====
function formatTime(date) {
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    const seconds = date.getSeconds().toString().padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
}

function updateSystemTime() {
    if (systemTime) {
        systemTime.textContent = formatTime(new Date());
    }
}

// ===== ERROR HANDLING =====
window.addEventListener('error', (e) => {
    console.error('Application error:', e.error);
});
