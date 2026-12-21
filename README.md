# SpeedForNeed — LAN Çok Oyunculu 3D Araba Yarışı

Bilgisayar Grafiği dersi için **TypeScript + Three.js (WebGL2) + Özel GLSL Shader'lar + Node.js WebSocket** ile sıfırdan geliştirilmiş, 8 oyuncuya kadar destekli çok oyunculu 3D araba yarışı oyunu.

## Öne Çıkan Özellikler

### 3D Grafik Boru Hattı, Kokpit ve Özel GLSL Shader'lar
- **Hiyerarşik 3D Araç ve GT3 Kokpit:** Dönen ön tekerlekler, yuvarlanan lastikler, dinamik SpotLight farlar, fren ışıkları, `B` tuşuyla açılan 3D OBB çarpışma kafesi ve canlı hız vektörü oku; **Araç İçi (Kokpit)** kamerasında dönen direksiyon simidi, karbon/alcantara konsol ve canlı dijital telemetri ekranı.
- **Özel GLSL Shader'lar:** 360° kesintisiz dokulu prosedürel bulut katmanlı (2048×1024 cumulus/cirrus) **Gökyüzü Kubbesi + Yıldızlar** shader'ı ve **ERS Egzoz Alevi** vertex/fragment shader'ı.
- **Sıfır-Tahsisli GPU Parçacık Sistemi & Yağmur:** `Float32Array` tabanlı parçacık motoru ile çarpışma kıvılcımları, ıslak zemin su spreyi, çakıl/kum tozu, ERS plazma izi ve 3D yağmur çizgileri.
- **4 Yarış Havası ve Dinamik Tutuş (Lobide Canlı 3D Önizleme):**
  - *Gece* (projektörlü kuru gece yarışı, %100 slick tutuş)
  - *Sabah* (berrak sabah güneşi ve uzun gölgeler, %100 kuru tutuş)
  - *Sabah Yağmurlu* (kapalı gökyüzü, ıslak yansımalı asfalt, %85 tutuş)
  - *Gece Yağmurlu* (sağanak gece yarışı, %80 tutuş ve su spreyi)
- **Canlı Mini-Harita ve Sade HUD:** İkinci **Ortografik Viewport** üzerinden çizilen yüksek kontrastlı canlı mini-harita, anlık sıralama, hız/vites/ERS göstergesi ve FPS/ping bilgisi.
- **Prosedürel Ses Motoru (Web Audio API):** Harici ses dosyası gerektirmeyen çift osilatörlü motor sesi, nitro/ERS tıslaması, çarpışma efekti, geri sayım bip'leri ve yağmur ambiyansı.

### Gerçek Ölçekli Prosedürel Pistler (Catmull-Rom Spline)
Her pistte 3D yükseklik profili, yanal viraj eğimi (banking), değişken pist genişliği, arazi teması (*yeşil*, *karlı*, *kumlu çöl*), kaçış alanları, kapalı tüneller, eğrilik yarıçapından hesaplanan **dinamik Yeşil → Sarı → Kırmızı GPU yarış çizgisi** (`L`) ve `150 / 100 / 50` fren tabelaları bulunur:
- **Bahreyn GP (5.41 km · Sakhir 1:1)** — Çöl/kum arazi, 15 viraj, T1 Schumacher, T9-10 ters eğimli iniş, T11-12 yokuş çıkışı ve Sakhir Kulesi.
- **Monza (5.79 km · 1:1 Hız Tapınağı)** — Rettifilo şikanı, Curva Grande, Lesmo (+20m), Tarihi Oval Köprüsü, Ascari ve Parabolica çakıl havuzları.
- **Monako GP (3.34 km · 1:1 Monte Carlo)** — Dar şehir duvarları (7–10m), Beau Rivage (+41m), Casino, Fairmont U-virajı, tam kapalı Louis II Tüneli ve Port Hercule.
- **Interlagos (4.31 km · 1:1 São Paulo)** — Senna S (-34m iniş), eğimli Curva do Sol, Mergulho, Junção ve Subida dos Boxes (+34m tırmanış).
- **Nürburgring 24h (7.6 km · Karlı Eifel)** — GP + Nordschleife, karlı Eifel dağları, Flugplatz, Fuchsröhre, 16° eğimli Karussell ve Hohe Acht (+78m).
- **Neon Ring Otoyolu (1.0 km · Karlı Viyadük & Tünel)** — Karlı kış otoyolu (+18.5m viyadük), eğimli hızlı virajlar ve kapalı otoyol tüneli.
- **Apex Grand Prix (1.3 km · Kumlu Çöl & Tünel)** — Kumlu çöl tepeleri (+23.5m), teknik S-şikanlar, galeri tüneli ve geniş kum kaçış alanları.

### 3×3 Matris Tabanlı Rijit Cisim Çarpışma & F1/NFS Araç Fiziği
- **2D SAT / OBB Çarpışma ve Bariyer Fiziği:** 3×3 homojen dönüşüm matrisi (`Mat3`) ve `[vx, vz, omega]` hız vektörü ile iki taraflı momentum + tork transferli araba-araba çarpışması ve 4 köşe temaslı pürüzsüz bariyer sürtünme (*wall-riding*) fiziği.
- **F1 Hibrit Güç Ünitesi & Sürüş Fiziği:** Gerçek F1 verileri (`798 kg`, `630 kW ICE + 120 kW MGU-K ERS`, `4.0 MJ` batarya, rejeneratif fren şarjı, 8 ileri şanzıman), merkezkaç kuvveti tutuş limiti ($F_c = m v^2 / R$) ve NFS tarzı kademeli frenleme (`Space`).
- **Eğim, Islak Zemin ve Pist Dışı Yüzeyler:** Yokuş yukarı/aşağı ayrı ivmelenme formülleri, yağmurda yüksek hız **aquaplaning** (su kızaklaması) etkisi ile asfalt kaçış, çakıl havuzu, kum ve çim yüzeylerde farklı tutuş/sürtünme katsayıları.

### Düşük Gecikmeli Tek Port LAN Çok Oyunculu
- **60 Hz İkili (Binary) WebSocket Protokolü:** `ArrayBuffer` / `DataView` tabanlı kompakt ikili paketler, `TCP_NODELAY`, sıfır-tick-beklemeli anlık oyuncu rölesi (zero-tick-wait binary relay) ve istemci öngörülü enterpolasyon.
- **Lobi, AI Botlar ve İzleme Modu:** 8 yarışçıya kadar oyuncu + AI bot desteği (8 yarışçı dolduktan sonra katılanlar otomatik **İzleyici** olarak alınır, yer açıldığında lobide otomatik yarışçı olur), host devri, tur sayısı seçimi (`1 / 2 / 3 / 5`) ve yarış sırasında/sonrasında **Spectate Modu**.

## Kurulum ve Çalıştırma

```bash
npm install
npm run start:lan
```

Veya Windows'ta doğrudan `start-lan.bat` dosyasına çift tıklayabilirsiniz.
- **Yerel:** `http://localhost:5173`
- **LAN:** Lobide gösterilen yerel ağ adresini aynı Wi-Fi/Hotspot üzerindeki arkadaşlarınızla paylaşın (Windows Güvenlik Duvarı için `allow-lan-firewall.bat` dosyasını bir kez yönetici olarak çalıştırabilirsiniz).
- **Geliştirme Modu:** `npm run dev` (istemci + sunucu hot-reload) · **Derleme Kontrolü:** `npm run build`

## Kontroller

| Tuş | İşlev |
| :--- | :--- |
| `W / A / D` veya Ok Tuşları | Gaz ve Yön |
| `Space` | Fren (MGU-K ERS / Nitro Şarj) |
| `S` / Aşağı Ok | Fren / Geri Vites |
| `Shift` | F1 ERS / Nitro (+120 kW) |
| `C` | Kamera Değiştir (Takip / Araç İçi / Kaput) |
| `L` | Dinamik Yarış Çizgisi Aç/Kapa |
| `B` | SAT/OBB Çarpışma Kutuları & Hız Vektörü |
| `Q / E` (veya Sol/Sağ Ok) | Yarış Bitince Spectate Yarışçı Değiştir |
| `R` | Piste Geri Dön |
| `M` | Ses Aç/Kapa |

## Proje Yapısı

```text
├── client/src/
│   ├── audio/        # Prosedürel Web Audio ses motoru
│   ├── graphics/     # Three.js sahne, GT3 araç/kokpit, GLSL shader'lar, pist, arazi ve parçacıklar
│   ├── network/      # 60 Hz ikili WebSocket LAN istemcisi
│   ├── physics/      # Araç fiziği ve çarpışma istemci entegrasyonu
│   └── main.ts       # Oyun döngüsü, HUD, lobi ve giriş yönetimi
├── server/
│   └── index.ts      # Tek port HTTP + WebSocket LAN sunucusu, 60 Hz simülasyon ve AI botlar
└── shared/
    ├── mathMatrix.ts       # 3×3 homojen dönüşüm matrisi ve vektör yardımcıları
    ├── netProtocol.ts      # İkili (binary) ağ paket kodlayıcı/çözücü
    ├── physicsCollision.ts # 2D SAT/OBB araba-araba ve bariyer çarpışma çözücü
    ├── themes.ts           # 4 hava/zaman modu ve ıslak/kuru tutuş parametreleri
    ├── track.ts            # 7 prosedürel pist, yükseklik, banking ve fren bölgeleri
    ├── types.ts            # Paylaşılan ağ ve durum tipleri
    └── vehicleSpecs.ts     # F1 araç özellikleri, eğim ve zemin fiziği formülleri
```
