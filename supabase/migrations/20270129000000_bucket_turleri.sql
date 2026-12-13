-- Güvenlik raporu md. 8 (2026-12-13): 'fotograflar' deposuna yalnız uygulamanın yüklediği türler ve en fazla 50 MB
update storage.buckets
set allowed_mime_types = array[
      'image/jpeg', 'image/png',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel', 'text/csv',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
      'video/mp4', 'video/quicktime', 'video/x-m4v', 'video/webm', 'video/3gpp',
      'audio/webm', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg'],
    file_size_limit = 52428800
where id = 'fotograflar';
