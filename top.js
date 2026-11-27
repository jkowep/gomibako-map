import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
    getFirestore, collection, doc, setDoc, deleteDoc,
    onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ---- Firebase 初期化 ----
const firebaseConfig = {
    apiKey: "AIzaSyBTYu_SDoHcQvZj5MdAgC40B4pcZOc3R5E",
    authDomain: "pdtest-6fbb5.firebaseapp.com",
    projectId: "pdtest-6fbb5",
    storageBucket: "pdtest-6fbb5.firebasestorage.app",
    messagingSenderId: "190378284461",
    appId: "1:190378284461:web:f6427c67d31691008f7d24",
    measurementId: "G-N70561CQSK"
};
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const reportsRef = collection(db, 'reports');

// ---- 多言語対応 ----
const translations = {
    ja: {
        locale: 'ja-JP',
        currentBtn: '現在地に戻る',
        statusNormal: '通常',
        statusFull: '満タン（報告: {time}）',
        reportBtn: '満タンを報告',
        clearBtn: '空になった',
        updateError: '更新に失敗しました。時間をおいて再度お試しください。',
        locationError: '現在地を取得できません。HTTPSで開いているか、位置情報の許可設定を確認してください。'
    },
    en: {
        locale: 'en-US',
        currentBtn: 'Back to my location',
        statusNormal: 'Normal',
        statusFull: 'Full (reported: {time})',
        reportBtn: 'Report as full',
        clearBtn: 'It has been emptied',
        updateError: 'Failed to update. Please try again later.',
        locationError: 'Unable to get your location. Please make sure the page is opened over HTTPS and location access is allowed.'
    },
    zh: {
        locale: 'zh-CN',
        currentBtn: '回到当前位置',
        statusNormal: '正常',
        statusFull: '已满（报告时间：{time}）',
        reportBtn: '报告已满',
        clearBtn: '已清空',
        updateError: '更新失败，请稍后再试。',
        locationError: '无法获取当前位置。请确认使用 HTTPS 打开，并已允许位置信息权限。'
    },
    ko: {
        locale: 'ko-KR',
        currentBtn: '현재 위치로 돌아가기',
        statusNormal: '보통',
        statusFull: '가득 참 (신고: {time})',
        reportBtn: '가득 참 신고',
        clearBtn: '비워졌어요',
        updateError: '업데이트에 실패했습니다. 잠시 후 다시 시도해 주세요.',
        locationError: '현재 위치를 가져올 수 없습니다. HTTPS로 열었는지, 위치 정보 권한이 허용되어 있는지 확인해 주세요.'
    }
};

// 保存済みの言語 → 端末の言語 → 日本語 の順で決める
function detectLang() {
    try {
        const saved = localStorage.getItem('lang');
        if (saved && translations[saved]) return saved;
    } catch (e) { /* localStorage が使えない環境では無視 */ }

    const nav = (navigator.language || 'ja').slice(0, 2);
    return translations[nav] ? nav : 'ja';
}

let currentLang = detectLang();

function t(key) {
    return translations[currentLang][key];
}

// ---- 地図 ----
const map = L.map('map').setView([36.5621, 136.6624], 13);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

// title / info を言語ごとに持たせる
const markers = [
    {
        id: 1, lat: 36.5780818, lng: 136.6478206,
        title: { ja: '金沢駅', en: 'Kanazawa Station', zh: '金泽站', ko: '가나자와역' },
        info:  { ja: '北陸の玄関口', en: 'Gateway to Hokuriku', zh: '北陆的门户', ko: '호쿠리쿠의 관문' }
    },
    {
        id: 2, lat: 36.5621401, lng: 136.6624034,
        title: { ja: '兼六園', en: 'Kenrokuen Garden', zh: '兼六园', ko: '겐로쿠엔' },
        info:  { ja: 'お庭の国宝', en: 'A national treasure of gardens', zh: '庭园中的国宝', ko: '정원의 국보' }
    },
    {
        id: 3, lat: 36.5304209, lng: 136.6276301,
        title: { ja: '金沢工業大学', en: 'Kanazawa Institute of Technology', zh: '金泽工业大学', ko: '가나자와 공업대학' },
        info:  { ja: '', en: '', zh: '', ko: '' }
    },
    {
        id: 4, lat: 36.5303, lng: 136.6363,
        title: { ja: '赤十字病院', en: 'Red Cross Hospital', zh: '红十字医院', ko: '적십자병원' },
        info:  { ja: '', en: '', zh: '', ko: '' }
    },
];

// ---- アイコン ----
const iconBase = {
    iconUrl: 'https://unpkg.com/leaflet/dist/images/marker-icon.png',
    shadowUrl: 'https://unpkg.com/leaflet/dist/images/marker-shadow.png',
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34]
};
const normalIcon = L.icon(iconBase);
const fullIcon = L.icon({ ...iconBase, className: 'marker-full' });

// ---- 報告状況（Firestore と同期する） ----
let reports = {}; // { ゴミ箱id: 報告時刻(ミリ秒) }

function buildPopup(marker) {
    const reportedAt = reports[marker.id];
    let statusHtml;

    if (reportedAt !== undefined) {
        const time = new Date(reportedAt).toLocaleString(t('locale'));
        statusHtml = `
            <div class="popup-status full">${t('statusFull').replace('{time}', time)}</div>
            <button class="report-btn clear" data-id="${marker.id}" data-action="clear">${t('clearBtn')}</button>
        `;
    } else {
        statusHtml = `
            <div class="popup-status">${t('statusNormal')}</div>
            <button class="report-btn" data-id="${marker.id}" data-action="report">${t('reportBtn')}</button>
        `;
    }

    return `
        <div class="popup-title">${marker.title[currentLang]}</div>
        <div class="popup-info">${marker.info[currentLang]}</div>
        ${statusHtml}
    `;
}

const leafletMarkers = {};

markers.forEach(function(marker) {
    const lm = L.marker([marker.lat, marker.lng], { icon: normalIcon }).addTo(map);
    // 開くたびに最新の状態・言語でポップアップを作る
    lm.bindPopup(function() { return buildPopup(marker); });
    leafletMarkers[marker.id] = lm;
});

// ---- Firestore の変更をリアルタイムで受け取る ----
onSnapshot(reportsRef, function(snapshot) {
    const latest = {};
    snapshot.forEach(function(d) {
        const ts = d.data().reportedAt;
        // 書き込み直後はサーバー時刻が未確定のため、現在時刻で代用する
        latest[d.id] = ts ? ts.toMillis() : Date.now();
    });
    reports = latest;

    markers.forEach(function(m) {
        const isFull = reports[m.id] !== undefined;
        leafletMarkers[m.id].setIcon(isFull ? fullIcon : normalIcon);
    });
}, function(error) {
    console.error('報告データを取得できませんでした', error);
});

// ---- 報告・解除ボタン ----
map.on('popupopen', function(e) {
    const btn = e.popup.getElement().querySelector('.report-btn');
    if (!btn) return;

    btn.addEventListener('click', async function() {
        const id = btn.dataset.id;
        btn.disabled = true;

        try {
            if (btn.dataset.action === 'report') {
                await setDoc(doc(db, 'reports', id), { reportedAt: serverTimestamp() });
            } else {
                await deleteDoc(doc(db, 'reports', id));
            }
            map.closePopup();
        } catch (error) {
            console.error('更新に失敗しました', error);
            alert(t('updateError'));
            btn.disabled = false;
        }
    });
});

// ---- 現在地 ----
let currentLat = null;
let currentLng = null;
let currentMarker = null;

function updateCurrentLocation() {
    navigator.geolocation.getCurrentPosition(
        function(position) {
            currentLat = position.coords.latitude;
            currentLng = position.coords.longitude;

            if (currentMarker !== null) {
                map.removeLayer(currentMarker);
            }

            currentMarker = L.marker([currentLat, currentLng], {
                icon: L.divIcon({
                    html: '<div class="current-location"></div>',
                    iconAnchor: [10, 10],
                    className: ''
                })
            }).addTo(map);

            map.setView([currentLat, currentLng], 16);
        },
        function(error) {
            console.log('現在地を取得できませんでした', error);
            if (error.code === 1) {
                alert(t('locationError'));
            }
        }
    );
}

updateCurrentLocation();

document.getElementById('current-btn').addEventListener('click', function() {
    if (currentLat !== null && currentLng !== null) {
        map.setView([currentLat, currentLng], 16);
    } else {
        updateCurrentLocation();
    }
});

// ---- 言語切り替え ----
const langButtons = document.querySelectorAll('#lang-switch button');
const currentBtn = document.getElementById('current-btn');

function applyLanguage() {
    document.documentElement.lang = currentLang;
    currentBtn.textContent = t('currentBtn');
    // 選択中の言語のボタンだけ強調する
    langButtons.forEach(function(b) {
        b.classList.toggle('active', b.dataset.lang === currentLang);
    });
    // 開いているポップアップは古い言語のままなので閉じる
    map.closePopup();
}

langButtons.forEach(function(b) {
    b.addEventListener('click', function() {
        currentLang = b.dataset.lang;
        try {
            localStorage.setItem('lang', currentLang);
        } catch (e) { /* 保存できなくても動作には影響なし */ }
        applyLanguage();
    });
});

applyLanguage();