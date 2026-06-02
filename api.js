/**
 * api.js - Supabase Veritabanı Servis Katmanı
 *
 * Bu dosyada Supabase (PostgreSQL) kullanarak bulut üzerinde
 * gerçek bir ilişkisel veritabanı çalıştırıyoruz.
 * Eski sql.js (localStorage) yapısından Supabase'e geçildi.
 *
 * Modüller:
 *   - supabaseClient  : Supabase bağlantı nesnesi
 *   - API nesnesi      : Tüm CRUD ve iş mantığı metodları
 */

// Supabase Bağlantı Ayarları
const supabaseUrl = 'https://prccznbktbbfwyxsfprr.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InByY2N6bmJrdGJiZnd5eHNmcHJyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAzOTQ3NDYsImV4cCI6MjA5NTk3MDc0Nn0.SndHx_h8SVLkuBIQih6UmhVnM5aZolCCVDkTCGOq8vI';
const supabaseClient = supabase.createClient(supabaseUrl, supabaseKey);

// Güvenlik: Şifreleri SHA-256 ile hashlemek için yardımcı fonksiyon
async function hashPassword(sifre) {
    const msgBuffer = new TextEncoder().encode(sifre);
    const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// Dışarıdan erişilen tüm veritabanı işlemleri bu nesnede toplanıyor
const API = {
    // Artık veritabanının tarayıcıda kurulmasını beklemeye gerek yok
    // Eski kodla uyumluluk için boş bir promise döndürüyoruz
    waitForInit: async () => { return true; },

    // İlanları Supabase'den Çek (filtreli)
    getIlanlar: async (filters = {}) => {
        let query = supabaseClient.from('ilanlar').select('*').order('id', { ascending: false });

        if (filters.kategori && filters.kategori !== 'Tümü') {
            query = query.eq('kategori', filters.kategori);
        }
        if (filters.calismaSekli && filters.calismaSekli !== 'Tümü') {
            query = query.eq('calisma_sekli', filters.calismaSekli);
        }
        if (filters.aramaMetni) {
            query = query.or(`pozisyon.ilike.%${filters.aramaMetni}%,sirket_adi.ilike.%${filters.aramaMetni}%`);
        }
        if (filters.lokasyon && filters.lokasyon.trim() !== '') {
            query = query.ilike('lokasyon', `%${filters.lokasyon.trim()}%`);
        }

        // Sayfalama desteği
        const limit = filters.limit || 50;
        query = query.limit(limit);
        if (filters.offset) {
            query = query.range(filters.offset, filters.offset + limit - 1);
        }

        const { data, error } = await query;
        if (error) throw new Error(error.message);
        return data;
    },

    // İlan Detay Çek
    getIlanDetay: async (id) => {
        const { data, error } = await supabaseClient.from('ilanlar').select('*').eq('id', id).single();
        if (error || !data) throw new Error('İlan bulunamadı');
        return data;
    },

    // Kayıt Ol
    register: async (ad, email, sifre, rol) => {
        // Basit XSS Koruması
        const guvenliAd = ad.replace(/</g, "&lt;").replace(/>/g, "&gt;");

        const hashedSifre = await hashPassword(sifre);

        // Email kontrolü
        const { data: existingUser } = await supabaseClient.from('kullanicilar').select('id').eq('email', email).single();
        if (existingUser) throw new Error('Bu e-posta adresi zaten kayıtlı.');

        const { data, error } = await supabaseClient.from('kullanicilar')
            .insert([{ ad: guvenliAd, email, sifre: hashedSifre, rol }])
            .select().single();

        if (error) throw new Error(error.message);
        localStorage.setItem('aktif_kullanici', JSON.stringify(data));
        return data;
    },

    // Giriş Yap
    login: async (email, sifre) => {
        const hashedSifre = await hashPassword(sifre);
        const { data, error } = await supabaseClient.from('kullanicilar')
            .select('*').eq('email', email).eq('sifre', hashedSifre).single();

        if (error || !data) throw new Error('E-posta veya şifre hatalı.');
        localStorage.setItem('aktif_kullanici', JSON.stringify(data));
        return data;
    },

    // Çıkış Yap
    logout: () => {
        localStorage.removeItem('aktif_kullanici');
    },

    // Aktif Kullanıcıyı Getir
    getCurrentUser: () => {
        const user = localStorage.getItem('aktif_kullanici');
        return user ? JSON.parse(user) : null;
    },

    // Profil Güncelle
    profilGuncelle: async (id, ad, bio, yetenekler, link) => {
        const { data, error } = await supabaseClient.from('kullanicilar')
            .update({ ad, bio, yetenekler, link }).eq('id', id).select().single();

        if (error) throw new Error(error.message);
        localStorage.setItem('aktif_kullanici', JSON.stringify(data));
    },

    // Başvuru Yap
    basvuruYap: async (userId, jobId) => {
        // Daha önce başvuru yapılmış mı kontrol et
        const { data: check } = await supabaseClient.from('basvurular')
            .select('id').eq('userId', userId).eq('jobId', jobId).single();

        if (check) throw new Error('Bu ilana zaten başvuru yaptınız.');

        const tarih = new Date().toLocaleDateString('tr-TR');
        const { error } = await supabaseClient.from('basvurular')
            .insert([{ userId, jobId, tarih, durum: 'Başvuru Alındı' }]);

        if (error) throw new Error(error.message);
    },

    // Başvuru İptal
    basvuruIptal: async (userId, jobId) => {
        const { error } = await supabaseClient.from('basvurular')
            .delete().eq('userId', userId).eq('jobId', jobId);
        if (error) throw new Error(error.message);
    },

    // Kullanıcı Başvurularını Getir (JOIN ile)
    getKullaniciBasvurulari: async (userId, limit = 50) => {
        const { data, error } = await supabaseClient.from('basvurular')
            .select(`durum, tarih, jobId, ilanlar(*)`)
            .eq('userId', userId)
            .order('id', { ascending: false })
            .limit(limit);

        if (error) return [];
        // Eski yapıya uygun formatlıyoruz (script.js ve profil.html uyumluluğu)
        return data.map(b => ({
            ...b.ilanlar,
            durum: b.durum,
            tarih: b.tarih,
            jobId: b.jobId
        }));
    },

    // Sadece Kurumsal Hesaplar İçin: İlan Ekle
    ilanEkle: async (sirket_adi, pozisyon, lokasyon, calisma_sekli, kategori, detay) => {
        const tarih = new Date().toLocaleDateString('tr-TR');
        const { error } = await supabaseClient.from('ilanlar')
            .insert([{ sirket_adi, pozisyon, lokasyon, calisma_sekli, kategori, tarih, detay }]);
        if (error) throw new Error(error.message);
    },

    // Kurumsal hesabın kendi açtığı ilanları getir
    getKurumsalIlanlari: async (sirket_adi, limit = 50) => {
        const { data, error } = await supabaseClient.from('ilanlar')
            .select('*').eq('sirket_adi', sirket_adi)
            .order('id', { ascending: false })
            .limit(limit);
        if (error) return [];
        return data;
    },

    // Kişiselleştirilmiş eşleştirme algoritması
    // Kullanıcının yeteneklerini ve bio metnini analiz ederek
    // en uygun ilanları skorlayıp döndürür.
    getEslesmeSkorlu: async (userId) => {
        const { data: user } = await supabaseClient.from('kullanicilar')
            .select('*').eq('id', userId).single();
        if (!user) return [];

        // Kullanıcı keyword listesi: yetenekler + bio
        const userKeywords = [];
        if (user.yetenekler) {
            user.yetenekler.split(',').map(y => y.trim().toLowerCase()).filter(Boolean).forEach(y => userKeywords.push(y));
        }
        if (user.bio) {
            const stopwords = ['ve', 'bir', 'bu', 'ile', 'da', 'de', 'için', 'olan', 'benim', 'ama', 'daha', 'gibi', 'olarak'];
            user.bio.toLowerCase().split(/[\s,;.!?]+/).filter(w => w.length >= 4 && !stopwords.includes(w)).forEach(w => userKeywords.push(w));
        }

        // Kategori -> anahtar kelime haritası
        const catMap = {
            'Yazılım': ['javascript', 'typescript', 'python', 'java', 'c++', 'c#', 'node', 'nodejs', 'react', 'vue', 'angular', 'backend', 'fullstack', 'api', 'rest', 'graphql', 'git', 'docker', 'kubernetes', 'linux', 'ruby', 'golang', 'rust', 'spring', 'django', 'flask', 'express', 'next', 'php', 'laravel', 'microservice', 'aws', 'devops', 'yazılım', 'kod', 'programlama', 'geliştirme'],
            'Web': ['web', 'html', 'css', 'react', 'vue', 'angular', 'frontend', 'tasarım', 'figma', 'ui', 'ux', 'wordpress', 'bootstrap', 'tailwind', 'sass', 'scss', 'webflow', 'next', 'nuxt', 'jquery', 'responsive', 'animasyon', 'svg', 'canva', 'sketch', 'adobexd', 'kullanıcı deneyimi', 'arayüz'],
            'Veri': ['python', 'pandas', 'numpy', 'sql', 'nosql', 'mysql', 'postgresql', 'mongodb', 'excel', 'tableau', 'powerbi', 'veri', 'data', 'analiz', 'analitik', 'istatistik', 'makine öğrenmesi', 'ml', 'tensorflow', 'pytorch', 'scikit', 'spark', 'hadoop', 'etl', 'pipeline', 'rapor', 'görselleştirme', 'keras', 'r dili'],
            'Pazarlama': ['pazarlama', 'marketing', 'seo', 'sem', 'sosyal medya', 'instagram', 'tiktok', 'google ads', 'meta ads', 'facebook', 'reklam', 'kampanya', 'dijital', 'içerik', 'content', 'copywriting', 'email', 'influencer', 'marka', 'marka yönetimi', 'analitik', 'crm', 'hubspot']
        };

        // Tüm ilanları çek (en son 100 ilan)
        const { data: ilanlar } = await supabaseClient.from('ilanlar')
            .select('*').order('id', { ascending: false }).limit(100);
        if (!ilanlar) return [];

        // Profil boşsa popüler ilanları döndür
        if (userKeywords.length === 0) {
            return ilanlar.slice(0, 6).map(i => ({ ...i, eslesme: 55, eslesme_label: 'Popüler' }));
        }

        const skorluIlanlar = ilanlar.map(ilan => {
            const ilanText = [ilan.pozisyon, ilan.detay, ilan.kategori, ilan.sirket_adi].join(' ').toLowerCase();
            const catKeys = catMap[ilan.kategori] || [];

            // FAKTÖR 1 - Metin Eşleşmesi (max 65 puan)
            const matchedInText = userKeywords.filter(uk => uk.length >= 2 && ilanText.includes(uk));
            const textScore = Math.min(65, matchedInText.length * 25);

            // FAKTÖR 2 - Kategori Uyumu (max 35 puan)
            const catMatchedSkills = userKeywords.filter(uk =>
                catKeys.some(kw => kw === uk || kw.includes(uk) || uk.includes(kw))
            ).length;
            const catScore = Math.min(35, catMatchedSkills * 18);

            const eslesme = Math.min(99, Math.max(12, textScore + catScore));

            let eslesme_label;
            if (eslesme >= 75) eslesme_label = 'En İyi Eşleşme';
            else if (eslesme >= 50) eslesme_label = 'Yeteneklerinle Uyumlu';
            else if (eslesme >= 28) eslesme_label = 'İlginizi Çekebilir';
            else eslesme_label = 'Keşfet';

            return { ...ilan, eslesme, eslesme_label };
        });

        return skorluIlanlar.sort((a, b) => b.eslesme - a.eslesme).slice(0, 6);
    },

    // ADMİN METOTLARI

    // İlan Sil (İlişkili başvuruları da siler - Cascade)
    ilanSil: async (id) => {
        // Önce ilana yapılmış başvuruları sil
        await supabaseClient.from('basvurular').delete().eq('jobId', id);

        // Sonra ilanı sil
        const { error } = await supabaseClient.from('ilanlar').delete().eq('id', id);
        if (error) throw new Error(error.message);
    }
};
