import {expect,type Page,type Route} from '@playwright/test'

export async function previewRegression(page:Page) {
  const panel=page.locator('#text-preview')
  const toggle=page.getByRole('button',{name:'Разобрать текст',exact:true})
  const input=panel.getByLabel('Одна операция · только предпросмотр')
  const run=panel.getByRole('button',{name:'Разобрать',exact:true})
  const result=panel.getByRole('status')
  const requests:string[]=[]
  const observe=()=>requests.push('request')
  const unavailable=(route:Route)=>route.abort('internetdisconnected')
  await expect(toggle).toHaveAttribute('aria-expanded','false')
  await toggle.focus()
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded','true')
  await expect(input).toHaveAttribute('autocomplete','off')
  page.on('request',observe)
  try {
    for(const [text,expected] of [
      ['Потратил 2,5 тысячи рублей','2500,00'],
      ['Кофе 4 евро','тип операции, счёт'],
      ['Обед 15 евро с Revolut','Счёт · Revolut'],
      ['Купил 2 кофе за 8 евро','Описание · 2 кофе'],
      ['Получил 10 евро на счёт «Восток», категория «Доход»','Доход · 10,00 EUR'],
      ['Перевёл 9 евро со счёта «А» на счёт «Б»','Перевод · 9,00 EUR'],
      ['Обменял 10 евро со счёта «А» на $11 на счёт «Б»','$ принят за USD'],
      ['Купил 5 евро с карты «А», категория «Б», описание «<script>долг 5 USD?</script>»','<script>долг 5 USD?</script>'],
      ['Получил 5 евро','счёт, категория'],
      ['Потратил 0,001 евро','двух знаков'],
      ['Потратил 5, евро с карты «А», категория «Кафе»','Проверьте формат суммы.'],
      ['Потратил 5. евро с карты «А», категория «Кафе»','Проверьте формат суммы.'],
      ['Перевёл 5 евро 5 евро со счёта «А» на счёт «Б»','Указано несколько сумм.'],
      ['Перевёл 5 евро на 5 EUR со счёта «А» на счёт «Б»','Перевод · 5,00 EUR'],
      ['Потратил 5 евро с карты «А», категория «Кафе» никогда','Неясно, что произошло.'],
      ['Потратил 5 евро с карты «А», категория «Кафе» отнюдь','Неясно, что произошло.'],
      ['Потратил 5 евро с карты «А», категория «Кафе» я я','Неясно, что произошло.'],
      ['Потратил 12.00 евро 50 центов с карты «А», категория «Кафе»','Проверьте формат суммы.'],
      ['Потратил 12 евро 50 центов с карты «А», категория «Кафе»','Расход · 12,50 EUR'],
      ['Взял кредит','Кредиты'],
      ['Завтра потрачу 5 евро','План'],
      ['Потратил 4 евро с карты «А», категория «Кафе» 01.01.2100','будущей датой'],
      ['я'.repeat(1001),'1 000 знаков'],
    ] as const) {
      await input.fill(text)
      await expect(result).toBeEmpty()
      await input.press('Enter')
      await expect(result).toBeEmpty()
      await run.dblclick()
      await expect(result).toContainText('Операция не сохранена.')
      await expect(result).toContainText(expected)
      await expect(panel.locator('script')).toHaveCount(0)
    }
    // Transport loss while Auth is still ready. The browser offline event
    // separately revokes access to the entire workspace.
    await page.route('**/*',unavailable)
    await input.fill('Не потратил 10 евро')
    await run.click()
    await expect(result).toContainText('Действие отрицается.')
    await expect(result).toContainText('счёт, категория')
    await panel.getByText('Очистить').click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('')
    await input.fill('Временный текст')
    await toggle.click()
    await toggle.click()
    await expect(input).toHaveValue('')
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await toggle.click()
    expect(requests).toHaveLength(0)
  } finally {
    page.off('request',observe)
    await page.unroute('**/*',unavailable)
  }
}
