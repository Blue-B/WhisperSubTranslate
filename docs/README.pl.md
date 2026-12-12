# Cueaxis

> Cueaxis do wersji 2.6.0 nazywała się **WhisperSubTranslate**. Ustawienia, modele i historia zostają: przy pierwszym uruchomieniu folder danych sam przenosi się z `%APPDATA%\WhisperSubTranslate` do `%APPDATA%\Cueaxis`.

[English](../README.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [中文](./README.zh.md) | Polski

Twórz napisy SRT z filmów i nagrań na swoim komputerze. Do rozpoznawania mowy służy Whisper, a w Windows możesz też wybrać Cohere Transcribe 2. Zapisz napisy w oryginale albo przetłumacz je offline za pomocą Hy-MT3 lub przez usługę online.

[Pierwsze kroki](#pierwsze-kroki) | [Rozmiary pobierania](#rozmiary-pobierania) | [Modele rozpoznawania mowy](#modele-rozpoznawania-mowy) | [Silniki tłumaczeń](#silniki-tłumaczeń) | [Historia zmian](CHANGELOG.md)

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
- Obsługiwane są m.in. filmy MP4, MKV i WebM oraz nagrania MP3, M4A, FLAC i WAV. Możesz też tłumaczyć gotowe pliki SRT.
- Tłumaczenie offline z Hy-MT3 po pobraniu modelu lub silniki online z własnymi kluczami, jeśli są wymagane.
- Odzyskiwanie pominiętej mowy w Windows, także cichej lub na tle muzyki.
- W Windows x64 w sekcji **Ustawienia → Transkrypcja** możesz włączyć oznaczanie zmiany mówcy znakiem `-` bez podawania imion. Ta eksperymentalna funkcja przy pierwszym użyciu pobiera ok. 276 MB.
- Naturalny podział napisów; koreański, japoński i chiński bez końcowej kropki (wielokropki, `?` i `!` pozostają).
- Automatyczne pobieranie modeli, kolejka, postęp na żywo i lokalna historia.
- Modele naprawy synchronizacji, automatyczne aktualizacje i opcjonalne anonimowe statystyki.

## Pierwsze kroki

### Użytkownicy

**[Pobierz najnowszy ZIP dla Windows x64 (ok. 0,26 GB)](https://github.com/Blue-B/Cueaxis/releases/latest)**

W sekcji Assets wybierz `Cueaxis-v<wersja>-win-x64.zip`, a nie archiwum z kodem źródłowym. Rozpakuj całość do nowego folderu i uruchom z niego `Cueaxis.exe`. Nie musisz instalować Pythona ani CUDA Toolkit. Na komputerach z kartą NVIDIA aplikacja jednorazowo pobiera w tle pakiet przyspieszenia GPU i sprawdza pliki. W systemie Linux uruchom program ze źródeł według instrukcji poniżej.

1. Przy pierwszym uruchomieniu aplikacja proponuje modele rozpoznawania mowy i tłumaczenia offline dopasowane do komputera. Możesz je zmienić. Po wybraniu **Pobierz później** tłumaczenie pozostaje wyłączone do czasu wyboru tłumacza. Aplikacja zapyta o zgodę przed pobraniem brakującego modelu.
2. Przeciągnij plik wideo lub audio do okna albo kliknij **Wybierz pliki**. W polu **Język transkrypcji** pozostaw **Automatycznie** lub wybierz język nagrania.
3. W sekcji **Silnik** po prawej kliknij **Rozpoznawanie mowy** lub **Tłumaczenie**, aby zmienić model. Jeśli widzisz tylko zainstalowane modele, przełącz **Zainstalowane** na **Wszystkie**. Do pobierania i usuwania modeli służy strona **Modele**.
4. Aby zapisać tylko oryginał, wybierz **Silnik → Tłumaczenie → Bez tłumaczenia**. W przeciwnym razie wybierz tłumacza i co najmniej jeden język w polu **Tłumacz na**.
5. Kliknij **Utwórz napisy**. Po zakończeniu w sekcji **Wynik** kliknij **Pokaż w folderze**, aby znaleźć pliki `.srt`.

Jeśli masz już plik SRT, dodaj go i wybierz tłumacza oraz język docelowy. Model rozpoznawania mowy nie jest potrzebny. Przy wyłączonym tłumaczeniu pliki SRT są pomijane.

#### Nazwy plików wynikowych

Te same reguły dotyczą filmów i nagrań audio. Bez tłumaczenia powstaje `video.srt`. Przy tłumaczeniu nazwę `video.srt` dostaje pierwszy zaznaczony język na liście. Na przykład przy tłumaczeniu z angielskiego na polski i turecki plik polski to `video.srt`, turecki to `video.tr.srt`, a oryginał to `video.en.srt`. Jeśli język źródłowy jest nieznany lub jest też językiem docelowym, oryginał zachowuje nazwę `video.srt`, a każde tłumaczenie dostaje kod języka. Tłumaczenie istniejącego pliku `movie.en.srt` na polski tworzy `movie.pl.srt`.

Domyślnie opcja **Zapisz też napisy oryginalne** jest włączona. Jeśli ją wyłączysz, aplikacja usunie utworzoną transkrypcję dopiero po udanym tłumaczeniu na wszystkie języki. Nie usuwa plików SRT dodanych przez użytkownika.

Domyślnie napisy trafiają do folderu pliku wejściowego, a w razie konfliktu nazw powstaje plik o nowej nazwie. W sekcji **Ustawienia → Wyjście i pobieranie** możesz zmienić folder, pomijać istniejące pliki lub je nadpisywać.

#### Rozmiary pobierania

Nie musisz pobierać wszystkich modeli. Do napisów w oryginale wystarczy jeden model rozpoznawania mowy. Do tłumaczenia offline dobierz jeden model Hy-MT3. Tabele podają przybliżone rozmiary pobieranych plików w jednostkach dziesiętnych, nie zużycie pamięci. Zostaw też miejsce na rozpakowaną aplikację i pliki tymczasowe.

| Aplikacja i dodatki             | Rozmiar |
| ------------------------------- | ------: |
| Windows x64 ZIP (2.6.0)         | 0.26 GB |
| Pakiet GPU NVIDIA (jednorazowo) | 0.97 GB |
| Zmiany mówcy (Windows x64)      |  276 MB |

W trybie automatycznym aplikacja najpierw próbuje użyć GPU. W trakcie pobierania pakietu NVIDIA Whisper i tłumaczenie lokalne mogą korzystać z Vulkan lub CPU.

| Rozpoznawanie mowy                                       | Rozmiar |
| -------------------------------------------------------- | ------: |
| Whisper tiny                                             | 77.7 MB |
| Whisper base                                             |  148 MB |
| Whisper small                                            |  488 MB |
| Whisper medium                                           | 1.53 GB |
| Whisper large-v3-turbo                                   | 1.62 GB |
| Whisper large-v3                                         | 3.10 GB |
| Cohere Transcribe 2 Nano                                 |  339 MB |
| Cohere Transcribe 2                                      | 1.52 GB |
| CrispASR (wspólny dla obu modeli Cohere)                 |   38 MB |
| Faster-Whisper-XXL + Whisper large-v2 (Dokładny / Lekki) | 4.51 GB |

**tylko Windows:** Cohere Transcribe 2 / Nano (CrispASR), Pod synchronizację (Faster-Whisper-XXL).

| Tłumaczenie offline |  Rozmiar |
| ------------------- | -------: |
| Hy-MT3 1.8B Q4      |  1.35 GB |
| Hy-MT3 1.8B Q8      |  1.91 GB |
| Hy-MT3 7B Q4        |  4.62 GB |
| Hy-MT3 7B Q6        |  6.16 GB |
| Hy-MT3 7B Q8        |  8.73 GB |
| Hy-MT3 30B-A3B IQ2  | 13.08 GB |
| Hy-MT3 30B-A3B Q4   | 19.50 GB |
| Hy-MT3 30B-A3B Q8   | 32.79 GB |

[Modele rozpoznawania mowy](#modele-rozpoznawania-mowy) | [Silniki tłumaczeń](#silniki-tłumaczeń) | [Przenośny układ danych](#przenośny-układ-danych)

### Programiści

```bash
npm ci
npm start
```

- Node.js >= 22.12.0 (zobacz `engines` w `package.json`); używaj pliku blokady z repozytorium
- Instalacja zależności przygotowuje też whisper.cpp (wersje CUDA i Vulkan w Windows); zapewnij kilka GB wolnego miejsca
- FFmpeg jest instalowany przez npm. Modele rozpoznawania mowy są pobierane w razie potrzeby.

Kod aplikacji znajduje się w `src/main/` (główny proces Electron i usługi), `src/preload/` (most do renderera), `src/renderer/` (interfejs) oraz `src/shared/` (współdzielone kanały IPC).

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci
npm start
```

Aby przyspieszyć przez CUDA, zainstaluj NVIDIA CUDA Toolkit przed `npm ci`. Ręczne kroki budowania whisper.cpp są w [CONTRIBUTING.md](../CONTRIBUTING.md).

- **Pęk kluczy w Linuxie**: klucze API są przechowywane przez Electron safeStorage (libsecret). Bez demona pęku kluczy (sesja SSH bez interfejsu, minimalny pulpit/WM) zapis wraca do starszego AES z kluczem zapisanym na stałe. Aplikacja rejestruje wyraźne ostrzeżenie i oznacza zapis jako `insecure`. Taki zapis **nie jest bezpieczny**. Zainstaluj `gnome-keyring` lub uruchom aplikację w sesji pulpitu z pękiem kluczy, aby włączyć bezpieczne przechowywanie.

### Budowanie (Windows)

```bash
npm run build-win -- --publish never   # wynik trafia do dist2/
```

Buduj w Windows, aby zależności Windows zostały zainstalowane normalnie. Przy budowaniu krzyżowym z Linuxa npm może pominąć opcjonalne pakiety tylko dla Windows. Obszar roboczy musi zawierać przypięte w pliku blokady pakiety `@node-llama-cpp/win-x64`, `win-x64-cuda`, `win-x64-cuda-ext` i `win-x64-vulkan`, w tym ich metadane JS/JSON oraz natywne pliki binarne. Sam udany build nie potwierdza, że lokalne tłumaczenie załaduje backend w Windows.

## Modele rozpoznawania mowy

### Whisper (whisper.cpp)

Whisper działa przez whisper.cpp na CUDA, Vulkan lub CPU, zależnie od sprzętu i wersji programu. Jeśli po odjęciu 1 GB na pulpit zostaje co najmniej 2 GB dedykowanej pamięci graficznej, aplikacja proponuje `large-v3-turbo`. W przeciwnym razie proponuje `small`, a przy mniej niż 8 GB RAM wybiera `base`.

| Model                  | Pobieranie | Zalecana VRAM | Szybkość   | Uwagi                                            |
| ---------------------- | ---------- | ------------- | ---------- | ------------------------------------------------ |
| Whisper tiny           | 77.7 MB    | 1 GB          | Najszybszy | Podstawowy                                       |
| Whisper base           | 148 MB     | 1 GB          | Szybki     | Dobry                                            |
| Whisper small          | 488 MB     | 1 GB          | Średni     | Lepszy                                           |
| Whisper medium         | 1.53 GB    | 2 GB          | Średni     | Bardzo dobry                                     |
| Whisper large-v3-turbo | 1.62 GB    | 2 GB          | Szybki     | Najlepszy ogólnie                                |
| Whisper large-v3       | 3.10 GB    | 4 GB          | Wolny      | Wolniejszy niż large-v3-turbo, ale dokładniejszy |

### Cohere Transcribe 2 (tylko Windows)

Oba modele rozpoznają [14 języków](#obsługa-języków). Oba modele korzystają z tego samego silnika CrispASR (38 MB, pobierany raz). W trybie automatycznym aplikacja próbuje użyć Vulkan, a w razie niepowodzenia przechodzi na CPU. Dla Cohere opcja tłumienia powtórzeń i zmyślonych napisów jest nieaktywna.

| Model                    | Pobieranie | Zalecana VRAM | Szybkość      | Uwagi                             |
| ------------------------ | ---------- | ------------- | ------------- | --------------------------------- |
| Cohere Transcribe 2 Nano | 339 MB     | 1 GB          | Bardzo szybki | Do komputerów z mniejszą pamięcią |
| Cohere Transcribe 2      | 1.52 GB    | 3 GB          | Szybki        | Do cichych dialogów               |

### Pod synchronizację / Faster-Whisper-XXL (tylko Windows)

Jeśli napisy rozmijają się z dźwiękiem, powtórz transkrypcję w trybie synchronizacji. Warianty Dokładny i Lekki korzystają z tego samego silnika Faster-Whisper-XXL (1.42 GB) i modelu Whisper large-v2 (3.09 GB). Wariant Lekki zużywa mniej pamięci graficznej. Na CPU oba używają int8.

| Model                       | Pobieranie | Zalecana VRAM | Szybkość | Uwagi                              |
| --------------------------- | ---------- | ------------- | -------- | ---------------------------------- |
| Whisper large-v2 (Dokładny) | 4.51 GB    | 4.5 GB        | Wolny    | Pierwsze pobranie z silnikiem      |
| Whisper large-v2 (Lekki)    | wspólny    | 3 GB          | Wolny    | Te same pliki co w trybie Dokładny |

Tryb synchronizacji obsługuje tylko CUDA i CPU. Bez CUDA oraz na kartach z serii RTX 50 korzysta z CPU. Aby użyć GPU na RTX 50, wybierz Whisper `large-v3-turbo`.

Rozmiary i wymagania pamięci są przybliżone. Rzeczywiste użycie RAM/VRAM zależy od backendu, modelu i ustawień; rozmiar pobieranego pliku nie oznacza zużycia pamięci podczas pracy.

## Silniki tłumaczeń

Hy-MT3 tłumaczy na komputerze i może uwzględniać sąsiednie wiersze napisów. Przy pierwszym uruchomieniu aplikacja proponuje model od 1.8B Q4 do 30B-A3B Q8 zależnie od pamięci graficznej. Jeśli wcześniej używany był Hy-MT2, Cueaxis przeniesie ustawienie na Hy-MT3 i pobierze nowy model przy pierwszym użyciu. W tabeli są też usługi online.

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

Przed pobraniem aplikacja ostrzega, jeśli może zabraknąć pamięci. Przed instalacją sprawdza rozmiar pliku i sumę SHA-256. Wynik weryfikacji niezmienionego pliku może wykorzystać także po ponownym uruchomieniu. Nieudane pobranie nie zastępuje zainstalowanego modelu. Jeśli suma kontrolna zainstalowanego modelu się nie zgadza, aplikacja usuwa plik i pobiera go ponownie przy następnym użyciu.

Tłumaczenie lokalne wybiera dostępny CUDA, Vulkan, Metal lub CPU niezależnie od rozpoznawania mowy. Inne zadania na GPU mogą je spowolnić. Gdy model mieści się w GPU tylko częściowo i przekroczy limit czasu odpowiedzi, może przejść na CPU do ponownego uruchomienia.

Domyślny tryb **Tłumacz pojedynczo** również może korzystać z GPU. **Automatycznie** to opcjonalna funkcja eksperymentalna, która dobiera pracę równoległą, gdy cały model jest na GPU CUDA i wystarcza pamięci. Może być wolniejsza, zwłaszcza przy krótkich zadaniach. W razie problemów wybierz Tłumacz pojedynczo. Przy błędzie przygotowania pracy równoległej lub braku pamięci, który pozwala na ponowienie, aplikacja zapowiada próbę pojedynczego tłumaczenia na tym samym GPU i zapisuje przyczynę w `errors.log`. To nie to samo co ponowienie na CPU w trybie automatycznego wyboru urządzenia; sukces nie jest gwarantowany.

### Jakość tłumaczenia (silnik offline)

Silnikiem lokalnym jest Tencent Hy-MT3 (domyślnie 1.8B, opcjonalnie 7B i 30B-A3B). [Raport Hy-MT3](https://arxiv.org/abs/2611.27673) Tencent podaje wyniki na standardowych benchmarkach tłumaczenia maszynowego; mierzą one sam model, nie aplikację Cueaxis.

![Oficjalne wyniki benchmarków Tencent Hy-MT3](../assets/hy-mt3-benchmark.pl.png)

Źródło: [oficjalny raport Tencent Hy-MT3, tabele 2 i 3](https://arxiv.org/html/2611.27673v2#S3.T2); wyniki modelu, nie ponownego testu aplikacji.

MyMemory ma dzienne limity; przy dłuższych zadaniach rozważ inny silnik.

## Obsługa języków

- Interfejs: koreański, angielski, japoński, chiński, polski
- 15 języków docelowych tłumaczenia: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- Whisper wykrywa język automatycznie. Ręcznie można wybrać 14 języków, w tym ukraiński (`uk`). Automatyczne wykrywanie obejmuje też języki spoza listy.
- Cohere Transcribe 2 i Nano obsługują 14 języków nagrania: koreański, angielski, japoński, chiński, wietnamski, arabski, francuski, niemiecki, hiszpański, portugalski, włoski, niderlandzki, grecki, polski

Dla greckiego, niderlandzkiego i wietnamskiego pozostaw **Język transkrypcji** na **Automatycznie**. Do języków spoza tej listy użyj Whisper.

## Przechowywanie danych

Ustawienia, pliki modeli, logi i historia są zapisywane lokalnie. Tłumaczenie online wysyła tekst napisów do wybranej usługi; lokalne tłumaczenie Hy-MT tego nie robi.

**Aktualizacje i anonimowe statystyki (2.6.0).** Aplikacja sprawdza aktualizacje przy uruchomieniu. Przy włączonym **Wysyłaj anonimowe statystyki użycia** (domyślnie) pierwsze udane sprawdzenie każdego dnia UTC wysyła na serwer aktualizacji projektu tylko te pola: wersję aplikacji, język interfejsu, losowy identyfikator instalacji, rodzaj karty graficznej (`nvidia`, `amd`, `intel`, `none`) oraz dla NVIDIA pamięć graficzną zaokrągloną w dół do progu (np. 6 lub 8 GB), identyfikator używanego modelu rozpoznawania mowy, sposób tłumaczenia (`local`, `deepl`, `openai`, `gemini`, `claude`, `custom`, `mymemory`, `none`) i identyfikator lokalnego modelu tłumaczenia, liczbę udanych zadań od ostatniego razu oraz liczbę niepowodzeń według krótkiego kodu błędu. Kolejne sprawdzenia tego dnia lub przy niedostępnym serwerze korzystają bezpośrednio z GitHuba bez identyfikatora. Nie wysyła nazw plików, ścieżek, napisów, kluczy API, nazw modeli w chmurze ani podpowiedzi. Wyłącz tę opcję w **Ustawienia → Aktualizacje i prywatność**, aby sprawdzać bezpośrednio w GitHubie bez identyfikatora. **Automatycznie pobieraj aktualizacje** (domyślnie włączone w przenośnym Windows) pobiera w tle podczas bezczynności, sprawdza SHA-256 i zastępuje folder aplikacji przy ponownym uruchomieniu, zachowując dane użytkownika. Starsze 2.5.2 trzeba zaktualizować ręcznie.

**Zgłoszenia błędów (2.6.0).** Po nieudanym zadaniu możesz nacisnąć **Zgłoś problem**. Aplikacja najpierw pokazuje dokładny tekst: wersję aplikacji, system, procesor, GPU/VRAM i RAM, silnik, model i urządzenie, kod i powód błędu oraz ostatnie 200 linii dziennika, w których nazwy plików, ścieżki folderów i tekst napisów zastąpiono `<file>`, `<path>` i `<text>`. Nic nie jest wysyłane, dopóki nie naciśniesz **Wyślij deweloperowi** (jedno zgłoszenie naraz, najwyżej 10 dziennie); możesz też skopiować tekst lub otworzyć wypełnione zgłoszenie na GitHubie. Każde zgłoszenie jest wysyłane z losowym identyfikatorem instalacji, tym samym co w codziennych statystykach użycia, więc można je powiązać z danymi użycia tej instalacji. Serwer przechowuje zgłoszenie przez 30 dni, a do ograniczania liczby wysyłek tylko solony skrót adresu sieciowego (nigdy sam adres), przez dwa dni. Kopiowanie informacji diagnostycznych w Ustawienia > Informacje używa tego samego zasłaniania.

| Dane                      | Lokalizacja                                                                 |
| ------------------------- | --------------------------------------------------------------------------- |
| Ustawienia i klucze API   | `%APPDATA%\Cueaxis\translation-config-safe.json`                            |
| Historia zadań            | `%APPDATA%\Cueaxis\history.json` (do 200 wpisów)                            |
| Logi błędów               | `%APPDATA%\Cueaxis\logs\errors.log`                                         |
| Modele rozpoznawania mowy | `%APPDATA%\Cueaxis\models\speech` (`whisper`, `cohere`, `sync`, `speakers`) |

Jeśli nazwa konta Windows zawiera znaki spoza ASCII, część plików Whisper i wykrywania zmian mówcy może znajdować się w osobnym folderze: `C:\Users\Public\Cueaxis-<SID>\models\speech`

Modele tłumaczenia lokalnego znajdują się w `%APPDATA%\Cueaxis\models\translation`. Powyższe ścieżki to domyślne lokalizacje Windows; tryb przenośny zmienia folder danych użytkownika.

Kopiowanie diagnostyki w Ustawieniach pomija klucze API, ścieżki i treść napisów. Przycisk otwierania lokalizacji logu błędów wskazuje rzeczywisty folder, również w trybie przenośnym. Jeśli log jeszcze nie istnieje, otwiera tylko folder, bez tworzenia pustego pliku. Przed udostępnieniem surowego logu sprawdź, czy nie zawiera prywatnych ścieżek lub treści.

Klucze API korzystają z bezpiecznego magazynu systemu, gdy jest dostępny (zobacz ostrzeżenie o pęku kluczy Linux powyżej). Nie dodawaj plików konfiguracji do Git ani do pakietu aplikacji. Historia zadań jest opcjonalna (przełącznik w Ustawieniach) i ograniczona do 200 wpisów.

### Przenośny układ danych

W Windows domyślny folder ustawień, historii i modeli to `%APPDATA%\Cueaxis`. Aby przechowywać je razem z aplikacją, przed uruchomieniem utwórz folder `portable-data/` obok `Cueaxis.exe`. Jeśli ustawiono zmienną środowiskową `WHISPER_PORTABLE_DATA`, jej wartość ma pierwszeństwo.

### Odinstalowanie i porządki

Najpierw sprawdź ścieżki w **Ustawienia → Informacje → Lokalizacja danych aplikacji**. **Jeśli używasz `portable-data/`, zrób kopię zapasową. Usunięcie folderu aplikacji usuwa też jego zawartość.** Zamknij Cueaxis i usuń rozpakowany folder. Dane zapisane poza nim pozostaną na dysku. Aby usunąć również je, sprawdź lokalizacje wskazane w aplikacji, w tym ewentualny osobny folder modeli mowy.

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
- Cohere Transcribe 2 / Nano: [CrispASR](https://github.com/CrispStrobe/CrispASR), [GGUF 2B](https://huggingface.co/cstr/cohere-transcribe-2.0-GGUF), [GGUF Nano](https://huggingface.co/cstr/cohere-transcribe-2.0-nano-GGUF)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD, `deepl-node`, `node-llama-cpp`, `axios` i inne zależności npm

Pełna lista dołączanych/pobieranych komponentów i ich licencji: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## Licencja

Copyright (C) 2024-2026 Blue-B. Licencja GNU GPL w wersji 3.0 lub nowszej ([LICENSE](../LICENSE)). Zewnętrzne API i usługi (DeepL, OpenAI, Gemini itd.) wymagają zgodności z ich własnymi warunkami.
