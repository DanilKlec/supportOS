-- Russian names for permissions that were still shown in English in "Роли и доступы".
update public.supportos_permissions set name = 'Проверка ответов ИИ' where id = 'ai.playground';
update public.supportos_permissions set name = 'Тесты ИИ' where id = 'ai.tests';
update public.supportos_permissions set name = 'Правила ответов ИИ' where id = 'ai.rules';
update public.supportos_permissions set name = 'Использование помощника ответа' where id = 'composer.use';
update public.supportos_permissions set name = 'Публикация материалов ИИ' where id = 'ai.publish';
update public.supportos_permissions set name = 'Общие инструкции ИИ' where id = 'ai.train';
