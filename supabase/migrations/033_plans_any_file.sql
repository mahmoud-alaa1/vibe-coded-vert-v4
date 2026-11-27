-- 033: plans accept any file format (reverses the PDF/DWG-only rule from 030). Rules only, no data touched.
alter table public.plans drop constraint if exists plans_file_type;
do $$
declare d_write text; n_write text;
begin
  d_write := pg_get_functiondef('public.storage_can_write(text)'::regprocedure);
  n_write := replace(d_write, $a$when (storage.foldername(p_name))[2] = 'plans' and lower(p_name) !~ '\.(pdf|dwg)$' then false
    $a$, '');
  n_write := replace(n_write, $a$when (storage.foldername(p_name))[2] in ('plans', 'renders') then$a$, $b$when (storage.foldername(p_name))[2] in ('plans', 'renders') then$b$);
  if n_write = d_write then raise exception 'storage function pattern not found'; end if;
  execute n_write;
end $$;
