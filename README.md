# VibeCodingNFS — LAN Çok Oyunculu 3D Araba Yarışı

Bilgisayar Grafiği dersi için **TypeScript + Three.js (WebGL2) + Özel GLSL Shader'lar + Node.js WebSocket** ile sıfırdan geliştirilmiş çok oyunculu 3D araba yarışı oyunu.

## Öne Çıkan Bilgisayar Grafiği ve Fizik Özellikleri

- **3D Grafik Boru Hattı ve Özel GLSL Shader'lar:**
  - Hiyerarşik 3D araba modeli (dönen ön tekerlekler, yuvarlanan tekerlekler, dinamik SpotLight farlar, fren ışıkları, alt neon, `B` tuşuyla açılan 3D OBB çarpışma kafesi ve canlı hız vektörü oku).
  - Özel GLSL **Gökyüzü Kubbesi + Yıldızlar + Kutup Aurorası** shader'ı ve **ERS Egzoz Alevi** vertex/fragment shader'ı.
  - `THREE.InstancedMesh` ile optimize edilmiş prosedürel çevre ve **ikinci Ortografik Viewport** üzerinden çizilen canlı mini-harita.
  - Lobide canlı 3D önizleme ile seçilebilen **4 yarış teması**: *Gece Neon*, *Gün Batımı Sahil*, *Gündüz Grand Prix*, *Kutup Aurora*.
- **Gerçek Ölçekli Prosedürel Pistler (Catmull-Rom Spline):**
  - *Monoposto GP (4.77 km)*, *Monza (5.78 km)*, *Monako (3.33 km)*, *Interlagos (4.31 km)*, *Nürburgring 24h Birleşik (7.62 km)*, *Apex Grand Prix*, *Neon Ring Otoyolu*.
  - Her pistin eğrilik yarıçapından hesaplanan **dinamik Yeşil → Sarı → Kırmızı GPU yarış çizgisi** (`L`) ve `150 / 100 / 50` mesafe fren tabelaları.
- **3x3 Matris Tabanlı Rijit Cisim Çarpışma & F1/NFS Araç Fiziği:**
  - 3x3 homojen dönüşüm matrisi (`Mat3`) ve `[vx, vz, omega]` hız vektörü ile **2D SAT / OBB araba-araba çarpışması** (iki taraflı momentum + tork) ve **4 köşe temaslı bariyer çarpışması**.
  - Gerçek F1 verileri (`798 kg`, `630 kW ICE + 120 kW MGU-K ERS`, `4.0 MJ` batarya, rejeneratif fren şarjı), merkezkaç kuvveti tutuş limiti (`F_c = m v² / R`) ve NFS tarzı kademeli frenleme (`Space`).
- **Tek Port Yüksek Performanslı LAN Çok Oyunculu:**
  - `TCP_NODELAY` + 20 Hz kompakt paketler + istemci öngörülü enterpolasyon (dead reckoning), AI bot rakipler ve yarış sonrası **Spectate (İzleme) Modu**.

## Kurulum ve Çalıştırma

```bash
npm install
npm run start:lan
```

Veya Windows'ta doğrudan `start-lan.bat` dosyasına çift tıklayabilirsiniz.
- **Yerel:** `http://localhost:5173`
- **LAN:** Lobide gösterilen yerel ağ adresini aynı Wi-Fi/Hotspot üzerindeki arkadaşlarınızla paylaşın (Windows Güvenlik Duvarı için `allow-lan-firewall.bat` dosyasını bir kez çalıştırabilirsiniz).

## Kontroller

| Tuş | İşlev |
| :--- | :--- |
| `W / A / D` veya Ok Tuşları | Gaz ve Yön |
| `Space` | Fren (MGU-K ERS Şarj) |
| `S` / Aşağı Ok | Fren / Geri Vites |
| `Shift` | F1 ERS Batarya (+120 kW) |
| `C` | Kamera Değiştir (Takip / Kaput / Kuşbakışı) |
| `L` | Dinamik Yarış Çizgisi Aç/Kapa |
| `B` | SAT/OBB Çarpışma Kutuları & Hız Vektörü |
| `Q / E` | Yarış Bitince Spectate Yarışçı Değiştir |
| `R` | Piste Geri Dön |
| `M` | Ses Aç/Kapa |
