# Cueaxis

> Cueaxis do wersji 2.6.0 nazywała się **WhisperSubTranslate**. Ustawienia, modele i historia zostają: przy pierwszym uruchomieniu folder danych sam przenosi się z `%APPDATA%\WhisperSubTranslate` do `%APPDATA%\Cueaxis`.

[English](../README.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [中文](./README.zh.md) | Polski

Twórz wielojęzyczne napisy z wideo lub audio lokalnie. Wygeneruj SRT za pomocą whisper.cpp, a potem przetłumacz go offline modelem Hy-MT3 lub silnikiem online.

> Aplikacja tworzy nowe napisy z dźwięku wideo (mowa na tekst). Nie wyciąga osadzonych ścieżek napisów ani nie czyta tekstu z ekranu (bez OCR).

## Podgląd

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/hero/hero-dark.png">
    <img src="../assets/hero/hero.png" alt="Cueaxis, główny interfejs" width="100%">
  </picture>
</p>

## Funkcje

- Lokalne rozpoznawanie mowy z wideo i audio, bez konta i wysyłania mediów.
- Tłumaczenie offline z Hy-MT3 po pobraniu modelu lub silniki online z własnymi kluczami, jeśli są wymagane.
- Odzyskiwanie pominiętej mowy w Windows, także cichej lub na tle muzyki.
- Naturalny podział napisów; koreański, japoński i chiński bez końcowej kropki (wielokropki, `?` i `!` pozostają).
- Automatyczne pobieranie modeli, kolejka, postęp na żywo i lokalna historia.
- Modele naprawy synchronizacji, automatyczne aktualizacje i opcjonalne anonimowe statystyki.

## Pierwsze kroki

### Użytkownicy

Pobierz najnowsze archiwum przenośne z [Releases](https://github.com/Blue-B/Cueaxis/releases), rozpakuj je i uruchom `Cueaxis.exe`. Po pobraniu wybranego modelu rozpoznawania mowy wyodrębnianie napisów działa w pełni offline. Tłumaczenie jest opcjonalne. Na komputerze z kartą NVIDIA aplikacja przy pierwszym uruchomieniu pobiera w tle jednorazowo pakiet przyspieszenia GPU NVIDIA (ok. 0,97 GB), sprawdza każdy plik i przechowuje go w folderze danych użytkownika, więc aktualizacje aplikacji nie pobierają go ponownie. Do czasu instalacji, a także bez karty NVIDIA, używane są Vulkan lub CPU.

#### Nazwy plików wynikowych

Bez tłumaczenia: `video.srt`. Z tłumaczeniem: pierwszy język docelowy to `video.srt`, transkrypcja to `video.<język-źródłowy>.srt`, a pozostałe tłumaczenia to `video.<język>.srt`. Jeśli język źródłowy jest nieznany lub jest też językiem docelowym, transkrypcja pozostaje w `video.srt`, a wszystkie tłumaczenia dostają kod języka. Tłumaczenie istniejącego SRT tworzy `name.<język>.srt` bez zmiany wejścia. Istniejące wyniki dostają nową nazwę, chyba że włączono nadpisywanie. Audio podlega tym samym regułom.

#### Rozmiary pobierania

Przybliżone rozmiary dziesiętne z przypiętych manifestów modeli. Rozmiary ZIP zmierzono na kompilacji 2.6.0. Modele pobiera się osobno; zostaw też miejsce na rozpakowaną aplikację i pliki tymczasowe.

| Pobieranie                      |          Rozmiar |
| ------------------------------- | ---------------: |
| Windows x64 ZIP (2.6.0)         |          0.26 GB |
| Pakiet GPU NVIDIA (jednorazowo) |          0.97 GB |
| `large-v3-turbo` (domyślny)     |          1.62 GB |
| `tiny` / `base`                 | 77.7 MB / 148 MB |
| Hy-MT3 1.8B Q4 (domyślny)       |          1.35 GB |
| Hy-MT3 1.8B Q8                  |          1.91 GB |
| Hy-MT3 7B Q4                    |          4.62 GB |
| Hy-MT3 7B Q6                    |          6.16 GB |
| Hy-MT3 7B Q8                    |          8.73 GB |
| Hy-MT3 30B-A3B IQ2              |         13.08 GB |
| Hy-MT3 30B-A3B Q4               |         19.50 GB |
| Hy-MT3 30B-A3B Q8               |         32.79 GB |

Dodatkowe pliki Sync: [Modele rozpoznawania mowy](#modele-rozpoznawania-mowy). Miejsce zapisu: [Przenośny układ danych](#przenośny-układ-danych).

### Programiści

```bash
npm ci
npm start
```

- Node.js >= 22.12.0 (zobacz `engines` w `package.json`); używaj pliku blokady z repozytorium
- Instalacja zależności przygotowuje też whisper.cpp (wersje CUDA i Vulkan w Windows); zapewnij kilka GB wolnego miejsca
- FFmpeg jest dołączony przez npm; wybrany model GGML pobiera się przy pierwszym użyciu

Kod aplikacji znajduje się w `src/main/` (główny proces Electron i usługi), `src/preload/` (most do renderera), `src/renderer/` (interfejs) oraz `src/shared/` (współdzielone kanały IPC).

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci   # whisper.cpp budowany ze źródeł
npm start
```

Aby przyspieszyć przez CUDA, zainstaluj NVIDIA CUDA Toolkit przed `npm ci`. Ręczne kroki budowania whisper.cpp są w [CONTRIBUTING.md](../CONTRIBUTING.md).

- **Pęk kluczy w Linuxie**: klucze API są przechowywane przez Electron safeStorage (libsecret). Bez demona pęku kluczy (sesja SSH bez interfejsu, minimalny pulpit/WM) zapis wraca do starszego AES z kluczem zapisanym na stałe. Aplikacja rejestruje wyraźne ostrzeżenie i oznacza zapis jako `insecure`. Taki zapis **nie jest bezpieczny**. Zainstaluj `gnome-keyring` lub uruchom aplikację w sesji pulpitu z pękiem kluczy, aby włączyć bezpieczne przechowywanie.

### Budowanie (Windows)

```bash
npm run build-win -- --publish never   # wynik trafia do dist2/
```

Buduj w Windows, aby zależności Windows zostały zainstalowane normalnie. Przy budowaniu krzyżowym z Linuxa npm może pominąć opcjonalne pakiety tylko dla Windows. Obszar roboczy musi zawierać przypięte w pliku blokady pakiety `@node-llama-cpp/win-x64`, `win-x64-cuda`, `win-x64-cuda-ext` i `win-x64-vulkan`, w tym ich metadane JS/JSON oraz natywne pliki binarne. Sam udany build nie potwierdza, że lokalne tłumaczenie załaduje backend w Windows.

## Silniki tłumaczeń

Pobierz raz model Tencent Hy-MT3, aby tłumaczyć napisy offline, albo użyj darmowych/płatnych silników online, z kluczami API tam, gdzie są wymagane.

VRAM / RAM w uwagach to wartości zalecane. Rozmiar pobierania nie oznacza zużycia pamięci podczas pracy.

| Silnik                                  | Offline | Klucz API | Koszt             | Uwagi                                                                                                 |
| --------------------------------------- | :-----: | :-------: | ----------------- | ----------------------------------------------------------------------------------------------------- |
| Hy-MT3 1.8B Q4 (lokalny, domyślny)      |   Tak   |    Nie    | Darmowy           | ~1,35GB, VRAM 2GB / RAM 4GB, na urządzeniu                                                            |
| Hy-MT3 1.8B Q8 (lokalny)                |   Tak   |    Nie    | Darmowy           | ~1,91GB, VRAM 4GB / RAM 4GB, wyższa precyzja                                                          |
| Hy-MT3 7B Q4 (lokalny)                  |   Tak   |    Nie    | Darmowy           | ~4,62GB, VRAM 6GB / RAM 8GB, dla kart graficznych 6 GB                                                |
| Hy-MT3 7B Q6 (lokalny)                  |   Tak   |    Nie    | Darmowy           | ~6,16GB, VRAM 8GB / RAM 12GB, dla kart graficznych 8 GB+                                              |
| Hy-MT3 7B Q8 (lokalny)                  |   Tak   |    Nie    | Darmowy           | ~8,73GB, VRAM 12GB / RAM 16GB, dla kart graficznych 12 GB+                                            |
| Hy-MT3 30B-A3B IQ2 (lokalny)            |   Tak   |    Nie    | Darmowy           | ~13,1GB, VRAM 16GB / RAM 16GB, największy model                                                       |
| Hy-MT3 30B-A3B Q4 (lokalny)             |   Tak   |    Nie    | Darmowy           | ~19,5GB, VRAM 24GB / RAM 32GB (Mac: 32GB pamięci)                                                     |
| Hy-MT3 30B-A3B Q8 (lokalny)             |   Tak   |    Nie    | Darmowy           | ~32,8GB, VRAM 36GB / RAM 48GB, jakość praktycznie jak oryginał                                        |
| MyMemory                                |   Nie   |    Nie    | Darmowy           | Obowiązują limity dzienne                                                                             |
| DeepL                                   |   Nie   |    Tak    | Zależny od planu  | Sprawdź aktualne limity API swojego konta                                                             |
| OpenAI (wybór modelu)                   |   Nie   |    Tak    | Płatny            | Wybierz lub wpisz model w Ustawieniach                                                                |
| Gemini (wybór modelu)                   |   Nie   |    Tak    | Zależny od modelu | Obowiązują limity konta ([pobierz klucz](https://aistudio.google.com/app/apikey))                     |
| Claude (wybór modelu)                   |   Nie   |    Tak    | Płatny            | Wybierz lub wpisz model w Ustawieniach ([pobierz klucz](https://console.anthropic.com/settings/keys)) |
| Niestandardowy dostawca zgodny z OpenAI |   Nie   |    Tak    | Różny             | Własny endpoint (OpenRouter, Ollama, vLLM, …)                                                         |

Lokalne tłumaczenie Hy-MT po pobraniu modelu nie wymaga klucza API ani połączenia z siecią i nie ma opłat za użycie. Przy tym silniku tekst napisów nie opuszcza komputera.

Przed pobraniem modelu lokalnego aplikacja porównuje zalecaną VRAM i RAM modelu z tym komputerem (na kartach NVIDIA pamięć graficzną podaną przez nvidia-smi, w pozostałych przypadkach odczytaną przez node-llama-cpp dla Vulkan lub Metal, oraz RAM komputera) i ostrzega, jeśli model prawdopodobnie będzie działał dużo wolniej albo się nie wczyta. Można mimo to kontynuować. Modele Hy-MT są pobierane z przypiętych rewizji, a przed instalacją sprawdzane są dokładne rozmiary plików i skróty SHA-256. Istniejące modele także są sprawdzane przed załadowaniem. Wyniki udanych kontroli niezmienionych plików są zapisywane w pamięci podręcznej na czas sesji aplikacji. Pobrany plik, który nie przejdzie kontroli, nigdy nie zastępuje zainstalowanego modelu; zainstalowany model, który nie przejdzie kontroli przed załadowaniem, jest usuwany i pobierany ponownie przy następnym użyciu.

Tłumaczenie lokalne wybiera dostępny CUDA, Vulkan, Metal lub CPU niezależnie od rozpoznawania mowy. Inne zadania na GPU mogą je spowolnić. Gdy model mieści się w GPU tylko częściowo i przekroczy limit czasu odpowiedzi, może przejść na CPU do ponownego uruchomienia.

Domyślny tryb **Tłumacz pojedynczo** również może korzystać z GPU. **Automatycznie** to opcjonalna funkcja eksperymentalna, która dobiera pracę równoległą, gdy cały model jest na GPU CUDA i wystarcza pamięci. Może być wolniejsza, zwłaszcza przy krótkich zadaniach. W razie problemów wybierz Tłumacz pojedynczo. Przy błędzie przygotowania pracy równoległej lub braku pamięci, który pozwala na ponowienie, aplikacja zapowiada próbę pojedynczego tłumaczenia na tym samym GPU i zapisuje przyczynę w `errors.log`. To nie to samo co ponowienie na CPU w trybie automatycznego wyboru urządzenia; sukces nie jest gwarantowany.

### Jakość tłumaczenia (silnik offline)

Silnikiem lokalnym jest Tencent Hy-MT3 (domyślnie 1.8B, opcjonalnie 7B i 30B-A3B). [Raport Hy-MT3](https://arxiv.org/abs/2611.27673) Tencent podaje wyniki na standardowych benchmarkach tłumaczenia maszynowego; mierzą one sam model, nie aplikację WhisperSubTranslate.

![Oficjalne wyniki benchmarków Tencent Hy-MT3](../assets/hy-mt3-benchmark.pl.png)

Źródło: [oficjalny raport Tencent Hy-MT3, tabele 2 i 3](https://arxiv.org/html/2611.27673v2#S3.T2); wyniki modelu, nie ponownego testu aplikacji.

MyMemory ma dzienne limity; przy dłuższych zadaniach rozważ inny silnik.

## Modele rozpoznawania mowy

Modele pobierają się na żądanie do `models/speech/`. Karty NVIDIA używają CUDA, inne karty ze wsparciem Vulkan (AMD, Intel) używają Vulkan, a CPU jest opcją zapasową. Wybierz rozmiar pasujący do GPU.

| Model                     | Rozmiar | VRAM   | Szybkość   | Uwagi                                            |
| ------------------------- | ------- | ------ | ---------- | ------------------------------------------------ |
| tiny                      | 77.7 MB | ~1GB   | Najszybszy | Podstawowy                                       |
| base                      | 148 MB  | ~1GB   | Szybki     | Dobry                                            |
| small                     | 488 MB  | ~1GB   | Średni     | Lepszy                                           |
| medium                    | 1.53 GB | ~2GB   | Średni     | Bardzo dobry                                     |
| large-v3                  | 3.10 GB | ~4GB   | Wolny      | Wolniejszy niż large-v3-turbo, ale dokładniejszy |
| large-v3-turbo (domyślny) | ~1,62GB | ~2GB   | Szybki     | Najlepszy ogólnie                                |
| large-v2 Sync             | 4.51 GB | ~4,5GB | Wolny      | Osobny silnik, naprawa synchronizacji            |
| large-v2 Sync Lite        | wspólny | ~3GB   | Wolny      | Ten sam plik co Sync, int8, niższy VRAM          |

Sync i Sync Lite współdzielą plik modelu i używają osobnego silnika Faster-Whisper: archiwum silnika około 1.42 GB + model około 3.09 GB, łącznie około 4.51 GB do pobrania. Wybierz je, gdy zwykłe modele tracą synchronizację.

Silnik Sync nie obsługuje jeszcze GPU z serii RTX 50; na tych kartach działa na CPU. Do rozpoznawania na GPU wybierz `large-v3-turbo`.

Rozmiary i wymagania pamięci są przybliżone. Rzeczywiste użycie RAM/VRAM zależy od backendu, modelu i ustawień; rozmiar pobieranego pliku nie oznacza zużycia pamięci podczas pracy.

## Obsługa języków

- Interfejs: koreański, angielski, japoński, chiński, polski
- 15 języków docelowych tłumaczenia: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- Rozpoznawanie mowy: ponad 100 języków przez whisper.cpp

## Przechowywanie danych

Ustawienia, pliki modeli, logi i historia są zapisywane lokalnie. Tłumaczenie online wysyła tekst napisów do wybranej usługi; lokalne tłumaczenie Hy-MT tego nie robi.

**Aktualizacje i anonimowe statystyki (2.6.0).** Aplikacja sprawdza aktualizacje przy uruchomieniu. Przy włączonym **Wysyłaj anonimowe statystyki użycia** (domyślnie) pierwsze udane sprawdzenie każdego dnia UTC wysyła na serwer aktualizacji projektu tylko te pola: wersję aplikacji, język interfejsu, losowy identyfikator instalacji, rodzaj karty graficznej (`nvidia`, `amd`, `intel`, `none`) oraz dla NVIDIA pamięć graficzną zaokrągloną w dół do progu (np. 6 lub 8 GB), identyfikator używanego modelu rozpoznawania mowy, sposób tłumaczenia (`local`, `deepl`, `openai`, `gemini`, `claude`, `custom`, `mymemory`, `none`) i identyfikator lokalnego modelu tłumaczenia, liczbę udanych zadań od ostatniego razu oraz liczbę niepowodzeń według krótkiego kodu błędu. Kolejne sprawdzenia tego dnia lub przy niedostępnym serwerze korzystają bezpośrednio z GitHuba bez identyfikatora. Nie wysyła nazw plików, ścieżek, napisów, kluczy API, nazw modeli w chmurze ani podpowiedzi. Wyłącz tę opcję w **Ustawienia → Aktualizacje i prywatność**, aby sprawdzać bezpośrednio w GitHubie bez identyfikatora. **Automatycznie pobieraj aktualizacje** (domyślnie włączone w przenośnym Windows) pobiera w tle podczas bezczynności, sprawdza SHA-256 i zastępuje folder aplikacji przy ponownym uruchomieniu, zachowując dane użytkownika. Starsze 2.5.2 trzeba zaktualizować ręcznie.

**Zgłoszenia błędów (2.6.0).** Po nieudanym zadaniu możesz nacisnąć **Zgłoś problem**. Aplikacja najpierw pokazuje dokładny tekst: wersję aplikacji, system, procesor, GPU/VRAM i RAM, silnik, model i urządzenie, kod i powód błędu oraz ostatnie 200 linii dziennika, w których nazwy plików, ścieżki folderów i tekst napisów zastąpiono `<file>`, `<path>` i `<text>`. Nic nie jest wysyłane, dopóki nie naciśniesz **Wyślij deweloperowi** (jedno zgłoszenie naraz, najwyżej 10 dziennie); możesz też skopiować tekst lub otworzyć wypełnione zgłoszenie na GitHubie. Każde zgłoszenie jest wysyłane z losowym identyfikatorem instalacji, tym samym co w codziennych statystykach użycia, więc można je powiązać z danymi użycia tej instalacji. Serwer przechowuje zgłoszenie przez 30 dni, a do ograniczania liczby wysyłek tylko solony skrót adresu sieciowego (nigdy sam adres), przez dwa dni. Kopiowanie informacji diagnostycznych w Ustawienia > Informacje używa tego samego zasłaniania.

| Dane                    | Lokalizacja                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ustawienia i klucze API | `%APPDATA%\Cueaxis\translation-config-safe.json`                                                                                                                                                                             |
| Historia zadań          | `%APPDATA%\Cueaxis\history.json` (do 200 wpisów)                                                                                                                                                                             |
| Logi błędów             | `%APPDATA%\Cueaxis\logs\errors.log`                                                                                                                                                                                          |
| Modele                  | `%APPDATA%\Cueaxis\models\speech` (folder danych użytkownika; konta Windows z nie-ASCII znakami używają krótkiej ścieżki 8.3 tego folderu lub `C:\Users\Public\Cueaxis-<SID>\models\speech` dostępnego tylko dla tego konta) |

Modele tłumaczenia lokalnego znajdują się w `%APPDATA%\Cueaxis\models\translation`. Powyższe ścieżki to domyślne lokalizacje Windows; tryb przenośny zmienia folder danych użytkownika.

Kopiowanie diagnostyki w Ustawieniach pomija klucze API, ścieżki i treść napisów. Przycisk otwierania lokalizacji logu błędów wskazuje rzeczywisty folder, również w trybie przenośnym. Jeśli log jeszcze nie istnieje, otwiera tylko folder, bez tworzenia pustego pliku. Przed udostępnieniem surowego logu sprawdź, czy nie zawiera prywatnych ścieżek lub treści.

Klucze API korzystają z bezpiecznego magazynu systemu, gdy jest dostępny (zobacz ostrzeżenie o pęku kluczy Linux powyżej). Nie dodawaj plików konfiguracji do Git ani do pakietu aplikacji. Historia zadań jest opcjonalna (przełącznik w Ustawieniach) i ograniczona do 200 wpisów.

### Przenośny układ danych

Domyślnie modele, pamięć podręczna i ustawienia znajdują się w `%APPDATA%` (dysk systemowy). Aby trzymać wszystko na dysku USB / zewnętrznym, utwórz folder `portable-data/` obok pliku wykonywalnego (lub ustaw zmienną środowiskową `WHISPER_PORTABLE_DATA` na ścieżkę folderu). Aplikacja przekieruje tam swój `userData`.

### Odinstalowanie i porządki

Cueaxis nie ma instalatora: aby usunąć aplikację, usuń rozpakowany folder. Modele, ustawienia, historia i logi nie są w tym folderze, tylko w folderze danych aplikacji: domyślnie `%APPDATA%\Cueaxis`, a jeśli obok `Cueaxis.exe` istnieje folder `portable-data`, to w nim. **Ustawienia → Informacje → Lokalizacja danych aplikacji** pokazuje rzeczywistą ścieżkę, zajęte miejsce i przycisk **Otwórz folder**. Usunięcie folderu aplikacji nie usuwa modeli; aby usunąć wszystko, usuń też folder danych aplikacji. Na koncie Windows z nazwą zawierającą znaki spoza ASCII modele rozpoznawania mowy mogą być w osobnym folderze (zob. tabelę wyżej); ten sam wiersz go wskazuje.

## Współtworzenie

Przed wysłaniem wkładu przeczytaj [warunki dla współtwórców](../CONTRIBUTING.md#contributor-terms).

Pull Requesty mile widziane. Nazewnictwo gałęzi, styl commitów, lista testów
ręcznych i ręczne budowanie whisper.cpp są w
[CONTRIBUTING.md](../CONTRIBUTING.md). Aby dodać język interfejsu lub język
docelowy tłumaczenia, zobacz [Przewodnik tłumaczeń](./TRANSLATION.md).

Tłumaczenia interfejsu w [`locales/*.json`](../locales/) prowadzi opiekun
projektu.

## Współtwórcy

Dziękujemy wszystkim, którzy pomagają ulepszać Cueaxis.

<a href="https://github.com/Blue-B"><img src="https://github.com/Blue-B.png?size=80" width="80" alt="Blue-B" title="Blue-B" /></a>
<a href="https://github.com/matbgn"><img src="https://github.com/matbgn.png?size=80" width="80" alt="matbgn" title="matbgn" /></a>
<a href="https://github.com/AtillaTahak" title="AtillaTahak"><img src="https://github.com/AtillaTahak.png?size=80" width="80" alt="AtillaTahak" /></a>

## Wsparcie

Jeśli ten projekt oszczędza Ci czas, wsparcie pomaga w poprawkach błędów, niezawodności modeli i nowych opcjach tłumaczeń.

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-EA4AAA?style=for-the-badge&logo=github-sponsors&logoColor=white)](https://github.com/sponsors/Blue-B) [![Buy Me A Coffee](https://img.shields.io/badge/Buy_Me_A_Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000)](https://buymeacoffee.com/beckycode7h) [![PayPal](https://img.shields.io/badge/Donate-PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/ncp/payment/ZEWFKDX595ESJ)

## Podziękowania

- whisper.cpp: Georgi Gerganov [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- Hy-MT3: Tencent [Tencent-Hunyuan/Hy-MT3](https://github.com/Tencent-Hunyuan/Hy-MT3); kwantyzacja Hy-MT3 7B Q4/Q6: [Xylolabs](https://huggingface.co/Xylolabs/Hy-MT3-7B-GGUF)
- FFmpeg: [ffmpeg.org](https://ffmpeg.org/)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD, `deepl-node`, `node-llama-cpp`, `axios` i inne zależności npm

Pełna lista dołączanych/pobieranych komponentów i ich licencji: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## Licencja

Copyright (C) 2024-2026 Blue-B. Licencja GNU GPL w wersji 3.0 lub nowszej ([LICENSE](../LICENSE)). Zewnętrzne API i usługi (DeepL, OpenAI, Gemini itd.) wymagają zgodności z ich własnymi warunkami.
