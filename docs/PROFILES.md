# Aktualizacja segmentów i profili BRoutera

1. Pobierz z dysku projektu aktualne pliki `.rd5` i podmień je w `routing/segments4`.
2. Pobierz z dysku aktualny folder `profiles2` i umieść go w folderze głównym projektu.
3. Skopiuj profile do kontenera Dockera z lokalnego folderu:

   ```bash
   docker cp ./profiles2/. trail-strider-brouter-1:profiles2/
   ```
   Jeśli powyższe polecenie nie działa sprawdź nazwę kontenera BRoutera na swoim urządzeniu:
   ```bash
   docker ps -a --format "{{.Names}}"
   ```

4. Uruchom kontenery:

   ```bash
   docker compose up -d
   ```

   Jeśli kontenery już działały, zrestartuj je:

   ```bash
   docker compose restart
   ```