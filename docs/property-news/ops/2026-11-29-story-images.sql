-- Property News: give published stories the publisher's own photo (media.py rules).
-- 102 stories: 85 had no picture, 17 showed a logo, icon,
-- advert or thumbnail instead of the story's photo. Each new picture was checked to be photo-sized.
-- A story is changed only while it still has the picture it had when this was written.
-- Check first (must work): select count(*) from news_items where review_status = 'published' and image_url is null;

-- Image servers outside the source's own domain that it serves story photos from.
update news_sources set parser_config = coalesce(parser_config, '{}'::jsonb)
       || jsonb_build_object('image_hosts', jsonb_build_array('cdn.radioafrica.digital'))
 where name = 'The Star Kenya';
update news_sources set parser_config = coalesce(parser_config, '{}'::jsonb)
       || jsonb_build_object('image_hosts', jsonb_build_array('citizentv.obs.af-south-1.myhuaweicloud.com'))
 where name = 'Citizen Digital';

with picture(id, old_url, new_url) as (values
    ('95fd8dc2-5915-4912-9951-473eeeea3b0a'::uuid, null, 'https://www.kenyanews.go.ke/wp-content/uploads/2026/09/AFFORDABLE-HOUSING-720x630.jpg'),
    ('b5968acf-9702-46b1-839e-fdfb6c8358ca'::uuid, null, 'https://www.kenyanews.go.ke/wp-content/uploads/2026/09/HOUSING-1200x630.jpeg'),
    ('ae3327c1-d5c3-4305-ad9f-07dc0813f5ff'::uuid, 'https://www.businessdailyafrica.com/resource/image/5498960/portrait_ratio1x1/150/150/a2de6b3ca1bab1a2c96221d7bbde8b76/Hp/affordable-housing.jpg', 'https://www.businessdailyafrica.com/resource/image/5283780/landscape_ratio3x2/1200/800/b905cb56db9fa489a19f0aadfd8b6a15/kP/frank.jpg'),
    ('81540df5-851a-4446-84b7-934acc215a23'::uuid, 'https://www.businessdailyafrica.com/resource/image/5523890/portrait_ratio1x1/150/150/e9334fd2d4319c8d70d9cdd110def0ce/IL/highrise-flats.jpg', 'https://www.businessdailyafrica.com/resource/image/4709082/landscape_ratio3x2/1200/800/4ddca0311d444a8a0536b12643e94843/Na/sakina.jpg'),
    ('655bc708-7213-4a64-b18d-afb069801fcc'::uuid, 'https://www.the-star.co.ke/android-chrome-192x192.png', 'https://cdn.radioafrica.digital/image/2026/04/bd8e738f-92cd-4ec1-b765-6a7135dd1f30.jpg?1790146427296'),
    ('9ffc3575-8aba-45bf-b573-d45273f49b50'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/bZ1v8J5sRgAelUMz3V4yexKSdbwcQ12RAKT4O7MQ.jpg'),
    ('0aa32547-7cf1-4ba1-b7fc-994186e85277'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/87de437bc83915e3.jpeg?v=1'),
    ('f7696646-306f-4391-afc4-6440cfe63424'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/fc474a6598dfeb54.jpeg?v=1'),
    ('d1386257-c35a-42bc-bf35-b4635035439f'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/6dee507d542ebbbd.jpeg?v=1'),
    ('9d08d574-5246-4256-98c3-b5ab95b9de4b'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/sSDEjGu7CaeYnuAILVWY9yxtMZS36PyVANskhyz8.jpg'),
    ('a5cf9a41-1c91-48da-b8a8-2c6636ad6b51'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/F6cdv4b9IltcS1QY1lpP4QKmoE27z77PnyTZGm4w.jpg'),
    ('08cc5437-79a8-48d7-ae03-57998abe5bba'::uuid, 'https://www.tv47.digital/wp-content/uploads/2026/09/WhatsApp-Image-2026-09-28-at-12.51.27-1501x1000.jpeg', 'https://www.tv47.digital/wp-content/uploads/2026/09/WhatsApp-Image-2026-09-28-at-12.51.27.jpeg'),
    ('c37e66cd-1ef1-4e1a-8a30-91ad14544004'::uuid, 'https://www.kbc.co.ke/wp-content/uploads/2026/07/Google-ads-5.jpg', 'https://www.kbc.co.ke/wp-content/uploads/2026/09/HTTKta1XYAEyf56-scaled.jpg'),
    ('a41252b2-31ff-4c2e-af55-31d1c569ed4a'::uuid, null, 'https://assets.citizen.digital/174325/conversions/afd07304-ede0-4393-9728-af8bd94ffafa_Baroda-og_image.webp'),
    ('ca6d05f4-381a-4899-8992-03e7edf9cf92'::uuid, 'https://www.kbc.co.ke/wp-content/uploads/2026/07/Google-ads-5.jpg', 'https://www.kbc.co.ke/wp-content/uploads/2026/09/HTJRyXuXAAAWXnt-scaled.jpg'),
    ('4002b343-6e70-4c72-b734-24871de222bb'::uuid, null, 'https://assets.citizen.digital/174325/conversions/afd07304-ede0-4393-9728-af8bd94ffafa_Baroda-og_image.webp'),
    ('16f8c6df-f777-4c43-87f5-055df45b9124'::uuid, null, 'https://citizentv.obs.af-south-1.myhuaweicloud.com/139614/conversions/times-og_image.webp'),
    ('30587ae4-ee7c-48c7-9618-5b0ed92a083b'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/0a59ce57e4bc4f0e.jpeg?v=1'),
    ('1668b671-aec6-4ac0-8ba1-4f7ba70ec593'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/xy2FxZ9f70uvXBXn1xdpUHrIQl0IrmnVpzv95uFJ.jpg'),
    ('7172c864-e5c0-4d88-b772-a868a2ebf375'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/xy2FxZ9f70uvXBXn1xdpUHrIQl0IrmnVpzv95uFJ.jpg'),
    ('d6f1a2da-6be1-4203-a672-fcbc1ea9b7a4'::uuid, null, 'https://www.kbc.co.ke/wp-content/uploads/2026/10/Ruto-Lamu-e1791041681350.jpeg'),
    ('53136774-9bbf-4201-b916-3e1f0b617cc6'::uuid, 'https://capitalethiopia.com/wp-content/uploads/2025/11/202403044a38b328-910c-80e1-6277-a5b959c48b92.jpg', 'https://capitalethiopia.com/wp-content/uploads/2026/10/photo_2026-10-09_20-54-20-1068x601.jpg'),
    ('c784ea52-b823-4424-b4b0-eb8817412e0f'::uuid, null, 'https://www.kbc.co.ke/wp-content/uploads/2026/10/land.gif'),
    ('87c1b7b0-e79f-4671-83dd-0a2dffe18f86'::uuid, 'https://www.tv47.digital/wp-content/uploads/2026/10/WhatsApp-Image-2026-10-03-at-8.38.01-AM-1501x1000.jpeg', 'https://www.tv47.digital/wp-content/uploads/2026/10/WhatsApp-Image-2026-10-03-at-8.38.01-AM.jpeg'),
    ('7ef394f6-b735-49e2-9310-dfa4ab844a15'::uuid, null, 'https://content.cushmanwakefield.com/api/public/content/5928c6ebab6b4e078625e5e52ac7a00b?v=09450a17&t=medq'),
    ('7050b3e0-36d6-4ae2-95c0-eb83a6799b19'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/8322166a4d530ba3.jpeg?v=1'),
    ('1ff2f19d-dbdb-4016-a1a6-14d4a76a0914'::uuid, 'https://www.businessdailyafrica.com/resource/image/4283530/portrait_ratio1x1/150/150/5455b94adbf8008f617935c3b6c3efdc/Tn/salt-miners.jpg', 'https://www.businessdailyafrica.com/resource/image/5632140/landscape_ratio3x2/1200/800/c0ce1ddc276870fd423b5eac79a998f0/fC/real-estate.jpg'),
    ('5e697346-7b06-48be-8017-88cddc710507'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/a289fd4c788deb53.jpeg?v=1'),
    ('063a71fd-33cf-4d8c-951b-7a4961e3013b'::uuid, null, 'https://www.kbc.co.ke/wp-content/uploads/2026/10/IMG-20261015-WA0006.jpg'),
    ('3f1ad27e-68fa-4f90-a7e9-2dc3cea74d6f'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/1ca245fde0afd29a.jpeg?v=1'),
    ('2260c9dd-0f22-43d6-a47c-a183467dbd74'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/4c827003dbb90ae6.jpeg?v=1'),
    ('bda8e079-dfb8-4209-b3c1-4624c2532afb'::uuid, null, 'https://content.cushmanwakefield.com/api/public/content/3180a3eff7ac4f8ea3e4d52508bb76e3?v=986e1ba9&t=medq'),
    ('ec3c2ab9-5f36-4542-89b2-a7fe784a4ad5'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/93750d24fa8d775c.jpeg?v=1'),
    ('859a5bd7-bbf6-4354-a58a-d32e8639fb63'::uuid, null, 'https://assets.citizen.digital/176092/conversions/ab2606ac-a87d-4173-aca3-d1f780fe47a7_Gachie-og_image.webp'),
    ('edd9ae12-2cfa-4927-8b42-909d667f615e'::uuid, null, 'https://assets.citizen.digital/176026/conversions/5aec6d6c-5f3d-4a38-ba4b-dc84b15e920c_KNCCI-og_image.webp'),
    ('a3566ac3-ed99-45bc-815a-cb0ba6678f9f'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/3a41fccf070e5e58.jpeg?v=1'),
    ('15744d23-8574-4f68-9b84-d3c31d3857e9'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/ae5b7d290161ee6b.jpeg?v=1'),
    ('91ace105-c35e-45be-92c5-3b12ce9c88cf'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/19a1e2a40cec3d3b.jpeg?v=1'),
    ('ce125bc9-93f2-4fa0-a20b-d061769fd474'::uuid, null, 'https://assets.citizen.digital/176131/conversions/1a20a65a-698e-4bdb-beff-a62703e998d1_WhatsApp-Image-2026-10-23-at-19.00.40-og_image.webp'),
    ('c734184f-a24d-4d17-9113-26297fa7e19f'::uuid, 'https://www.tv47.digital/wp-content/uploads/2026/10/HVVTd51W8AAy8A7-1498x1000.jpg', 'https://www.tv47.digital/wp-content/uploads/2026/10/HVVTd51W8AAy8A7-scaled.jpg'),
    ('c29740f8-9bb1-4cb0-8568-0bc16366597c'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/c2b0bd607d613d6d.jpeg?v=1'),
    ('2baa0e9c-22a3-437f-b546-126f44601135'::uuid, null, 'https://assets.citizen.digital/176111/conversions/7a3fa37c-ea47-46f9-be53-a7ba54de2753_Copy-of-YT-thumb-%2827%29-og_image.webp'),
    ('f642ed7d-7afa-4f2a-9858-326b5200dbcb'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/596f0bf70e77470e.jpeg?v=1'),
    ('6ec91511-a1dd-4a58-9ad0-9149e6e73939'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/196b7062f5ac4507.jpeg?v=1'),
    ('c1feb427-082b-4cd3-8170-f51889687719'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/7f00b6bd0e166d21.jpeg?v=1'),
    ('4d601de4-3048-4cb7-ba30-abe4163776b0'::uuid, null, 'https://assets.citizen.digital/176148/conversions/886d2c92-fdab-428f-9db8-e5a1e5f05891_WhatsApp-Image-2026-10-24-at-08.45.13-og_image.webp'),
    ('47919c3d-5dc6-4afe-ae15-c4b6ba29d390'::uuid, 'https://capitalethiopia.com/wp-content/uploads/2025/11/202403044a38b328-910c-80e1-6277-a5b959c48b92.jpg', 'https://capitalethiopia.com/wp-content/uploads/2026/10/1Capital-1068x524-1.png'),
    ('20c14542-0909-45e6-beb4-620bf9eb711c'::uuid, null, 'https://assets.citizen.digital/176148/conversions/886d2c92-fdab-428f-9db8-e5a1e5f05891_WhatsApp-Image-2026-10-24-at-08.45.13-og_image.webp'),
    ('2381e94a-9618-4055-a242-05af978e6b7b'::uuid, null, 'https://assets.citizen.digital/176171/conversions/0929e6cb-3c88-43c7-811e-167668b68344_NCA-og_image.webp'),
    ('5c1b85f4-e600-4a2a-aa13-51a2a406764d'::uuid, null, 'https://www.kenyaengineer.co.ke/wp-content/uploads/2026/08/asal-water.png'),
    ('061d2463-d8ae-4fc0-8fc3-789064f240d4'::uuid, null, 'https://assets.citizen.digital/176255/conversions/69c35d76-127d-42b6-b4c5-bb2c0d4c6260_1000256805-og_image.webp'),
    ('b7a2e450-f2f6-4440-bd15-0d67739da460'::uuid, null, 'https://assets.citizen.digital/176137/conversions/3bc55996-ddc7-4d04-b23a-94ce4b226510_eastleigh-og_image.webp'),
    ('be05e275-1117-473d-8733-6b4bab57efd6'::uuid, null, 'https://assets.citizen.digital/153373/conversions/odpp-og_image.webp'),
    ('28297ff2-fe9d-4870-97a6-377052426881'::uuid, null, 'https://assets.citizen.digital/176029/conversions/a7649d75-a6a9-4868-b4a9-6ee096d7961d_ruto-og_image.webp'),
    ('0830dbe8-c695-4d0b-93c3-70926a275576'::uuid, null, 'https://www.kenyaengineer.co.ke/wp-content/uploads/2026/10/9ASR-Ventures-Infinity-Industrial-Park-Artists-Impression.jpg-scaled.jpg'),
    ('fe35c88a-62f8-4e56-b502-fdff4ff34ddd'::uuid, null, 'https://assets.citizen.digital/176275/conversions/89003c5e-53b1-4877-a16c-6b88af5881d6_Rongai-fire-og_image.webp'),
    ('c09a1059-a6e9-45a6-8552-9d45859e32f6'::uuid, null, 'https://www.ktpress.rw/wp-content/uploads/2026/10/20261027_183355.jpg'),
    ('fbdd4914-6926-40cd-8dc1-640ac711e1ee'::uuid, null, 'https://assets.citizen.digital/176379/conversions/4459eae0-1ed2-48aa-9d41-d1ee60d32c48_Eastleigh-og_image.webp'),
    ('dbb86ef7-8cee-42b0-bb16-b7ec5f931acb'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/622090a333e78d08.jpeg?v=1'),
    ('ded96552-4a84-490b-aa1a-d9109b016762'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/b48f2cedeba4bd09.jpeg?v=1'),
    ('716dd23a-0706-481e-8732-b540f863364c'::uuid, 'https://vaal.co.ke/wp-content/plugins/wp-social-reviews/assets/images/svg/whatsapp.svg', 'https://vaal.co.ke/wp-content/uploads/2026/10/vaal-masterplan-aerial-render.webp'),
    ('04989a47-5f86-401d-8a18-cd5f0bc6664a'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/CW8uVKmQTQQE0etz09RJvpQRTUHYeSvuLEnRRXqA.jpg'),
    ('2a87e944-8d9f-4465-b254-07534c5107e8'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/s6WaiToSHzeS7nDTOuhbTitHUxrzN1uzR6f0CChT.jpg'),
    ('fc6e8014-1cd7-4ebf-a751-8845c0535c7c'::uuid, null, 'https://assets.citizen.digital/176379/conversions/4459eae0-1ed2-48aa-9d41-d1ee60d32c48_Eastleigh-og_image.webp'),
    ('42d333fc-1680-4901-a08a-2ccae1b7dc99'::uuid, null, 'https://assets.citizen.digital/176137/conversions/3bc55996-ddc7-4d04-b23a-94ce4b226510_eastleigh-og_image.webp'),
    ('a7cb9e78-155d-4986-ac6b-1def80c6d36f'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/WMatCOt146jRhWok7V4LbfLkUlCJu7Kym75TqOpH.jpg'),
    ('366958e2-ec77-42eb-abd4-be614c59f4ee'::uuid, null, 'https://www.businessdailyafrica.com/resource/image/5569716/landscape_ratio3x2/1200/800/7d28f27bc859c6d9b980f88362375f4/yA/mall.jpg'),
    ('631f5ede-3595-441b-b811-1a04c6a57bbc'::uuid, null, 'https://assets.citizen.digital/176750/conversions/f14319e7-6f22-4784-9a60-fa4f859f1bbf_AFP__20261023__AA_23102026_3007083__v1__HighRes__RescueOperationsUnderwayInNairobiAf-og_image.webp'),
    ('8c2ee770-3502-4040-94e1-2743b01619f3'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/05325a04b05457a4.jpeg?v=1'),
    ('163d069c-639a-48c9-a3fa-e1df0aae1d95'::uuid, null, 'https://assets.citizen.digital/176379/conversions/4459eae0-1ed2-48aa-9d41-d1ee60d32c48_Eastleigh-og_image.webp'),
    ('9906be01-25f1-4169-928c-305b81f5f8de'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/7a1da8cd1b903a0a.jpeg?v=1'),
    ('6eb45434-1972-4d87-b089-fc8ec1f324f4'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/19aa83164f30af72.jpeg?v=1'),
    ('ff6eb447-44af-40f2-956e-074daa123490'::uuid, 'https://www.tv47.digital/wp-content/uploads/2026/11/863678742_1967595357548023_5439371603650196209_n-1498x1000.jpg', 'https://www.tv47.digital/wp-content/uploads/2026/11/863678742_1967595357548023_5439371603650196209_n-scaled.jpg'),
    ('29998946-ad84-4574-9033-263a3a3f2728'::uuid, null, 'https://assets.citizen.digital/176379/conversions/4459eae0-1ed2-48aa-9d41-d1ee60d32c48_Eastleigh-og_image.webp'),
    ('cfd503e9-d161-44e6-b550-98a86e658f10'::uuid, null, 'https://www.kbc.co.ke/wp-content/uploads/2026/11/IMG-20261110-WA0002.jpg'),
    ('08f0af7f-37fa-4948-9885-776c2a54d9db'::uuid, null, 'https://capitalfm.africa/wp-content/uploads/2026/11/IMG-20261111-WA0010-1200x630.jpg'),
    ('47f73b3f-b396-4525-ad19-4a37b22f4a2f'::uuid, null, 'https://capitalfm.africa/wp-content/uploads/news/2025/12/IMG_4048-scaled.jpeg'),
    ('60f0c30c-334a-445e-b8ab-40645b36c675'::uuid, null, 'https://www.kbc.co.ke/wp-content/uploads/2026/11/HW2LokzXEAAv0To.jpg'),
    ('f75d298e-e47f-4c78-9b03-39b998c8afd9'::uuid, null, 'https://assets.citizen.digital/177092/conversions/9d414b6b-ede6-4ecf-99f5-605407f79870_WhatsApp-Image-2026-11-11-at-3.25.13-PM-og_image.webp'),
    ('9acf4bdc-e518-4084-b0fe-39ecd7566832'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/1OniilxGeKY4CldttjO8HI4ybKJ33OwCqrTtyS2I.jpg'),
    ('71f9372d-8d72-4216-9087-2046c52d7d4b'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/0nkpWwKNNIplbsDZ1Qh7siQB1wbwtKgYove85gTw.jpg'),
    ('4e55b1d3-a30f-44f4-b765-1763f7556c0f'::uuid, null, 'https://www.kbc.co.ke/wp-content/uploads/2026/11/syokimau.jpeg'),
    ('a43fc2d3-24b0-48c8-8ee4-24b67e0d27cb'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/136b4bd8aa1dc80b.jpeg?v=1'),
    ('e6859876-c0e2-4ea4-bb99-5eed50cc94a2'::uuid, null, 'https://assets.citizen.digital/176543/conversions/26b7f1c4-c48b-4d97-9d8c-5a11e740a243_AFP__20261024__D4AK9TR__v1__MidRes__KenyaAccident-og_image.webp'),
    ('77e20fde-6fd2-4cbb-8c6e-832b11733789'::uuid, null, 'https://assets.citizen.digital/177384/conversions/e2e64d8b-e100-4084-948e-614eacf240f3_abd-%2813%29-og_image.webp'),
    ('4ea6c24e-68b8-46ea-8651-65c43d736bba'::uuid, null, 'https://www.kenyaengineer.co.ke/wp-content/uploads/2026/10/construction-safety.jpg'),
    ('86756421-65a9-4fa3-92f1-16d390f031d9'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/28f0ad967f5c87b0.jpeg?v=1'),
    ('d71a594b-38bd-42eb-86fb-edc9cb2444f9'::uuid, null, 'https://assets.citizen.digital/177265/conversions/6da71f41-0695-4b08-a970-32d583b1f4fa_1000352159-og_image.webp'),
    ('963139e4-4a50-4b63-9ce4-6f1272c7e11b'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/a2d6b9deb1daef28.jpeg?v=1'),
    ('dff2afb8-3f15-4e76-87a5-7de19dd74aa4'::uuid, null, 'https://capitalfm.africa/wp-content/uploads/2026/11/PIC-2-1200x630.jpg'),
    ('795c5c5b-12ab-4715-90e1-eee7190feeeb'::uuid, null, 'https://assets.citizen.digital/177480/conversions/396d0124-1f71-4a0f-9911-60ff8d93bbe6_WhatsApp-Image-2026-11-20-at-15.34.47-og_image.webp'),
    ('b45a3a55-492c-4165-8650-ca50e177b530'::uuid, null, 'https://assets.citizen.digital/177779/conversions/6489dfcd-f7f6-49fa-9434-f22fb0685c7e_Ruto-in-Bungoma-og_image.webp'),
    ('b9e9ad51-1319-4066-9703-b134e9426d3c'::uuid, null, 'https://assets.citizen.digital/111938/Kirima.JPG?x-image-process=image/resize,m_lfit,w_640/format,webp/quality,q_80'),
    ('34410e30-d6cb-41c0-8a30-a3d143b3fc88'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/9QcuJ0Z3rpFHAiQQylm53KPxVHiQjnRePD3KcCsU.jpg'),
    ('cc04cab0-47ac-4bcf-9808-20c3b79b177f'::uuid, null, 'https://cdn.tuko.co.ke/images/1200x675/3b30f4cda7708541.jpeg?v=1'),
    ('1f47f064-57f7-4fbf-86fb-1bf745f12722'::uuid, null, 'https://assets.citizen.digital/177791/conversions/bdec3cc5-5558-41de-9da1-18350cb79762_PS-Ngeno-og_image.webp'),
    ('66d815b5-8da8-48c3-9632-486f75faf3d2'::uuid, 'https://constructionkenya.com/wp-content/uploads/2020/09/Nav.png', 'https://www.constructionkenya.com/wp-content/uploads/2026/11/Rosslyn-Grove-Estate.jpg'),
    ('9dd4dbdd-144e-41a5-a571-b98d3e5beaf4'::uuid, 'https://constructionkenya.com/wp-content/uploads/2020/09/Nav.png', 'https://www.constructionkenya.com/wp-content/uploads/2018/07/dam-project.jpg'),
    ('f7f03663-0b33-4a42-891a-2944bd9091fa'::uuid, 'https://constructionkenya.com/wp-content/uploads/2020/09/Nav.png', 'https://www.constructionkenya.com/wp-content/uploads/2026/11/Muzi-Tulivu.jpg'),
    ('8f0bfb8c-3818-4027-980d-1f3f9aa3ec11'::uuid, null, 'https://cdn.standardmedia.co.ke/images/articles/thumbnails/J6roYFZV9NDyQSajBdbBG6doFEmxdQVX0HsJeBBQ.jpg'),
    ('19d9e958-b71e-46cb-867c-ccfae48c2723'::uuid, 'https://www.kenyans.co.ke/files/styles/article_inner/public/images/media/kpa-kenya-ports-authority-october-2026.jpg.webp?itok=rd-DeK38', 'https://www.kenyans.co.ke/files/styles/article_style/public/images/media/sgr-uganda.jpg.webp?itok=aQi_xFxb'),
    ('dd7b5b03-4b3b-4647-b725-eb84b27f4435'::uuid, null, 'https://www.businessdailyafrica.com/resource/image/5686838/landscape_ratio3x2/1200/800/39d8479bfeb84a494e1b7a7dc5627b67/Gj/gavelcourt.jpg')
), changed as (
  update news_items i
     set image_url = p.new_url, updated_at = now()
    from picture p
   where i.id = p.id and i.image_url is not distinct from p.old_url
  returning i.id, i.source_id, p.old_url, p.new_url
)
insert into news_events(news_id, source_id, event_type, payload)
select id, source_id, 'item_image_changed',
       jsonb_build_object('change', 'story-images-2026-11-29', 'old_image_url', old_url, 'new_image_url', new_url)
  from changed;

select count(*) as stories_changed from news_events
 where event_type = 'item_image_changed' and payload->>'change' = 'story-images-2026-11-29';
