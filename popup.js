const STORAGE_KEYS = {
    level: 'tdtu_auto_survey_level',
    customText: 'tdtu_auto_survey_text',
    autoSubmit: 'tdtu_auto_survey_auto_submit'
};

function bindPersistedField(el, key, eventName, readProp, writeProp) {
    try {
        const saved = localStorage.getItem(key);
        if (saved !== null) writeProp(el, saved);
    } catch (_) {
        // Ignore storage errors if disabled in browser context
    }
    el.addEventListener(eventName, () => {
        try {
            localStorage.setItem(key, String(readProp(el)));
        } catch (_) {}
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const levelSelect = document.getElementById('level');
    const customTextInput = document.getElementById('customText');
    const autoSubmitCheckbox = document.getElementById('autoSubmit');

    bindPersistedField(
        levelSelect,
        STORAGE_KEYS.level,
        'change',
        el => el.value,
        (el, val) => {
            if (el.querySelector(`option[value="${CSS.escape(val)}"]`)) el.value = val;
        }
    );
    bindPersistedField(
        customTextInput,
        STORAGE_KEYS.customText,
        'input',
        el => el.value,
        (el, val) => {
            el.value = val;
        }
    );
    bindPersistedField(
        autoSubmitCheckbox,
        STORAGE_KEYS.autoSubmit,
        'change',
        el => el.checked,
        (el, val) => {
            el.checked = val === 'true';
        }
    );
});

document.getElementById('fillBtn').addEventListener('click', async () => {
    const selectedLevel = document.getElementById('level').value;
    const isAutoSubmit = document.getElementById('autoSubmit').checked;
    const customText = document.getElementById('customText').value;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || typeof tab.id !== 'number') {
        return;
    }

    try {
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: autoFillForm,
            args: [selectedLevel, isAutoSubmit, customText]
        });
    } catch (err) {
        alert(`Unable to access this page: ${err.message}`);
    }
});

function autoFillForm(level, isAutoSubmit, customText) {
    const levelIndexMap = { rd0: 0, rd1: 1, rd2: 2, rd3: 3, rd4: 4, rd5: 5 };
    const rawLevelIdx = Object.prototype.hasOwnProperty.call(levelIndexMap, level) ? levelIndexMap[level] : 5;

    function dispatchInputEvents(el) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function setElementValue(el, value) {
        el.value = value;
        dispatchInputEvents(el);
    }

    function getOptionLabelText(input) {
        const label = input.closest('label');
        if (!label) return (input.value || '').trim();
        const span = label.querySelector('.mlm span, span');
        return ((span ? span.textContent : label.textContent) || input.value || '').trim();
    }

    function forEachRadioInGroup(input, cb) {
        if (input.type !== 'radio' || !input.name) return;
        const scope = input.closest('.group, #bangks_CLO, form') || document;
        scope.querySelectorAll(`input[type="radio"][name="${CSS.escape(input.name)}"]`).forEach(cb);
    }

    function selectCheckInput(input) {
        if (!input || input.disabled) return;
        const wrapper = input.closest('.iradio_square-green, .icheckbox_square-green, [class*="iradio_"], [class*="icheckbox_"]');
        const helper = wrapper ? wrapper.querySelector('.iCheck-helper') : null;

        if (!helper) {
            if (input.type === 'radio' || !input.checked) input.click();
            return;
        }

        if (!input.checked) {
            helper.click();
        }
        // Fallback for static/offline HTML snapshots where iCheck listeners are not attached
        if (!input.checked) {
            forEachRadioInGroup(input, radio => {
                radio.checked = false;
                const w = radio.closest('.iradio_square-green, [class*="iradio_"]');
                if (w) w.classList.remove('checked');
            });
            input.checked = true;
            if (wrapper) wrapper.classList.add('checked');
            input.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (wrapper && !wrapper.classList.contains('checked')) {
            wrapper.classList.add('checked');
        }
        // Clean stale outer iCheck wrappers on Chrome "Save Page As" HTML snapshots
        if (wrapper && wrapper.parentElement && wrapper.parentElement.matches('[class*="iradio_"]')) {
            forEachRadioInGroup(input, radio => {
                const outer = radio.parentElement && radio.parentElement.parentElement;
                if (outer && outer.matches('[class*="iradio_"]')) outer.classList.remove('checked');
            });
        }
    }

    function pickRadioForQuestion(radios) {
        if (radios.length === 0) return { target: null, scaleLabel: null };

        const items = radios.map(input => ({
            input,
            text: getOptionLabelText(input)
        }));

        const allNumeric = items.length >= 2 && items.every(item => /^\d+$/.test(item.text));
        if (allNumeric) {
            const sorted = [...items].sort((a, b) => Number(a.text) - Number(b.text));
            const targetIndex = Math.round((rawLevelIdx / 5) * (sorted.length - 1));
            const chosen = sorted[targetIndex];
            return {
                target: chosen.input,
                scaleLabel: `${chosen.text}/${sorted[sorted.length - 1].text}`
            };
        }

        const alreadyChecked = radios.find(r => r.checked);
        if (alreadyChecked) {
            return { target: alreadyChecked, scaleLabel: null };
        }

        const nonTextItems = items.filter(item => {
            const type = item.input.getAttribute('data-type');
            return type !== 'text' && type !== 'textarea';
        });
        const candidates = nonTextItems.length > 0 ? nonTextItems : items;
        const offlineMatch = candidates.find(item => /trực tiếp|offline/i.test(item.text));
        return { target: (offlineMatch || candidates[0]).input, scaleLabel: null };
    }

    function isVisibleActionButton(btn) {
        return Boolean(
            btn &&
            !btn.classList.contains('hidden') &&
            !btn.disabled &&
            window.getComputedStyle(btn).display !== 'none'
        );
    }

    // 1. Legacy TDTU lecturer evaluation form (rd0..rd5, txt1/txt2, btnTiepTuc)
    const oldRadios = document.querySelectorAll(`input[type="radio"][value="${CSS.escape(level)}"]`);
    if (oldRadios.length > 0) {
        let checkCount = 0;
        oldRadios.forEach(radio => {
            radio.click();
            checkCount++;
        });

        const textValue = typeof customText === 'string' ? customText : '';
        const txt1 = document.getElementById('txt1');
        const txt2 = document.getElementById('txt2');
        if (txt1) setElementValue(txt1, textValue);
        if (txt2) setElementValue(txt2, textValue);

        if (isAutoSubmit) {
            const submitBtn = document.getElementById('btnTiepTuc');
            if (submitBtn) {
                // Tự động bấm sau 0.5 giây để web nhận hết dữ liệu radio
                setTimeout(() => {
                    submitBtn.click();
                }, 500);
            } else {
                alert(`Checked ${checkCount} questions, but couldn't find the Submit button. Please click it manually.`);
            }
        } else {
            alert(`Successfully checked ${checkCount} questions at level: ${level}. Remember to click the Submit button manually!`);
        }
        return;
    }

    // 2. Course feedback / iCheck survey form (#bangks and #bangks_CLO)
    const bangks = document.getElementById('bangks');
    const bangksClo = document.getElementById('bangks_CLO');
    const visibleGroups = bangks ? Array.from(bangks.querySelectorAll('.group:not(.hidden)')) : [];
    const cloVisible = Boolean(bangksClo && !bangksClo.classList.contains('hide'));

    const questions = [];
    visibleGroups.forEach(group => {
        group.querySelectorAll(':scope > div[id^="CH_"]:not(.Title)').forEach(q => questions.push(q));
    });
    if (cloVisible) {
        bangksClo.querySelectorAll(':scope > div[id^="CLO_"]').forEach(q => questions.push(q));
    }

    if (questions.length === 0) {
        alert('No evaluation form found on this page!');
        return;
    }

    const hasCustomText = typeof customText === 'string' && customText.trim().length > 0;
    let choiceCount = 0;
    let textFilledCount = 0;
    let missingRequiredTextCount = 0;
    let lastScaleLabel = null;

    questions.forEach(question => {
        const minRequired = Number(question.getAttribute('data-min') || '0');

        const radios = Array.from(question.querySelectorAll('input[type="radio"]'));
        if (radios.length > 0) {
            const { target, scaleLabel } = pickRadioForQuestion(radios);
            if (target) {
                selectCheckInput(target);
                choiceCount++;
                if (scaleLabel) lastScaleLabel = scaleLabel;
            }
        }

        const checkboxes = Array.from(question.querySelectorAll('input[type="checkbox"]'));
        if (checkboxes.length > 0) {
            let checkedCount = checkboxes.filter(cb => cb.checked).length;
            const targetMin = Math.max(minRequired, checkedCount);
            if (checkedCount < targetMin) {
                const nonTextCbs = checkboxes.filter(cb => {
                    const t = cb.getAttribute('data-type');
                    return !cb.checked && t !== 'text' && t !== 'textarea';
                });
                const otherCbs = checkboxes.filter(cb => !cb.checked && !nonTextCbs.includes(cb));
                for (const cb of [...nonTextCbs, ...otherCbs]) {
                    if (checkedCount >= targetMin) break;
                    selectCheckInput(cb);
                    if (cb.checked) checkedCount++;
                }
            }
            if (checkedCount > 0) choiceCount++;
        }

        const selects = Array.from(question.querySelectorAll('select'));
        selects.forEach(select => {
            const validOptions = Array.from(select.options).filter(opt => opt.value && !opt.hasAttribute('data-hidden'));
            const selectedValid = Array.from(select.selectedOptions).filter(opt => opt.value && !opt.hasAttribute('data-hidden'));
            if (selectedValid.length < minRequired && validOptions.length > 0) {
                const needed = select.multiple ? Math.min(minRequired, validOptions.length) : 1;
                for (let i = 0; i < needed; i++) {
                    validOptions[i].selected = true;
                }
                select.dispatchEvent(new Event('change', { bubbles: true }));
                const bsContainer = select.closest('.bootstrap-select');
                const display = bsContainer ? bsContainer.querySelector('.filter-option-inner-inner') : null;
                if (display) {
                    display.textContent = validOptions.slice(0, needed).map(o => o.textContent.trim()).join(', ');
                }
            }
            if (Array.from(select.selectedOptions).some(o => o.value)) {
                choiceCount++;
            }
        });

        const standaloneTexts = Array.from(
            question.querySelectorAll('input[type="text"]:not([id^="textinput_"]), textarea:not([id^="textinput_"])')
        ).filter(el => !el.closest('.bootstrap-select') && !el.closest('.hidden'));

        standaloneTexts.forEach(input => {
            if (hasCustomText) {
                setElementValue(input, customText);
                textFilledCount++;
            } else if (minRequired > 0 && input.value.trim() === '') {
                missingRequiredTextCount++;
            }
        });

        const visibleConditionalTexts = Array.from(
            question.querySelectorAll('input[id^="textinput_"], textarea[id^="textinput_"]')
        ).filter(el => !el.closest('.hidden'));

        visibleConditionalTexts.forEach(input => {
            if (hasCustomText) {
                setElementValue(input, customText);
                textFilledCount++;
            }
        });

        const dateInputs = Array.from(question.querySelectorAll('input[type="date"][id^="CTL_"]'));
        dateInputs.forEach(input => {
            if (minRequired > 0 && !input.value) {
                const today = new Date();
                const yyyy = today.getFullYear();
                const mm = String(today.getMonth() + 1).padStart(2, '0');
                const dd = String(today.getDate()).padStart(2, '0');
                setElementValue(input, `${yyyy}-${mm}-${dd}`);
                textFilledCount++;
            }
        });
    });

    if (choiceCount === 0 && textFilledCount === 0 && missingRequiredTextCount === 0) {
        alert('No evaluation form found on this page!');
        return;
    }

    if (missingRequiredTextCount > 0) {
        if (isAutoSubmit) {
            alert(
                `Checked ${choiceCount} question(s), but ${missingRequiredTextCount} required text field(s) are still empty. Enter text in the extension's text box or fill them manually before submitting.`
            );
        } else {
            const scaleNote = lastScaleLabel ? ` (scale: ${lastScaleLabel})` : '';
            alert(
                `Checked ${choiceCount} question(s)${scaleNote}. Note: ${missingRequiredTextCount} required text field(s) are still empty — enter text in the extension's text box or fill them manually.`
            );
        }
        return;
    }

    const btnNext = document.getElementById('btnNext');
    const btnFinish = document.getElementById('btnFinish');
    const submitBtn = isVisibleActionButton(btnNext)
        ? btnNext
        : (isVisibleActionButton(btnFinish) ? btnFinish : null);

    if (isAutoSubmit) {
        if (submitBtn) {
            setTimeout(() => {
                submitBtn.click();
            }, 500);
        } else {
            alert(
                `Filled ${choiceCount} choice(s) and ${textFilledCount} text field(s), but couldn't find the Submit/Next button. Please click it manually.`
            );
        }
    } else {
        const parts = [];
        if (choiceCount > 0) parts.push(`${choiceCount} choice question(s)`);
        if (textFilledCount > 0) parts.push(`${textFilledCount} text field(s)`);
        const scaleNote = lastScaleLabel ? ` at scale ${lastScaleLabel}` : '';
        alert(`Successfully filled ${parts.join(' and ')}${scaleNote}. Remember to click the Submit button manually!`);
    }
}
