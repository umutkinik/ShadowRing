//! III World War çok oyunculu katmanı.
//!
//! **Yetkili sunucu** modeli: simülasyon yalnızca sunucuda çalışır (`ww3-core`); istemciler
//! komut gönderir, sunucu her istemciye **kendi gözünden** (Fog of War uygulanmış) ikili kareler
//! akıtır. İstemci simülasyon çalıştırmadığı için hile (harita açma, kaynak düzenleme) mümkün
//! değildir ve senkron kopması (desync) olmaz.
//!
//! - [`proto`]: TCP üzerinde uzunluk önekli çerçeveler ve mesaj tipleri
//! - [`server`]: sunucu (tek oyunculu sürücüyle aynı kare politikası, istemci başına)
//! - [`client`]: istemci (masaüstü kabuğu bunu kullanır; ev sahibi de kendi sunucusuna bağlanır)
//! - [`discovery`]: yerel ağda (LAN) UDP yayınıyla oyun bulma

pub mod client;
pub mod discovery;
pub mod proto;
pub mod server;
